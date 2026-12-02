"""Static cache policy shared by the source and portable delivery entry points."""
from email.utils import formatdate
import hashlib
import json
import re

from fastapi.staticfiles import StaticFiles
from starlette.datastructures import Headers
from starlette.responses import FileResponse
from starlette.staticfiles import NotModifiedResponse

CACHE_EPOCH_COOKIE = "radio_static_epoch"
_CACHE_EPOCH = re.compile(r"[A-Za-z0-9._-]{1,80}")


def static_etag(stat_result):
    """离线包可能把 mtime 统一归零；加入 inode 与 ctime，换包后同大小文件也不会得到相同 ETag。"""
    base = "-".join(str(value) for value in (
        stat_result.st_mtime_ns, stat_result.st_ctime_ns, stat_result.st_size, stat_result.st_ino))
    return '"' + hashlib.sha256(base.encode("ascii")).hexdigest()[:32] + '"'


def package_cache_epoch(manifest):
    """受控版本号只用于标记浏览器缓存是否已按本版本清理；清单无效时不清理。"""
    try:
        if manifest.stat().st_size > 5 * 1024 * 1024:
            return None
        version = json.loads(manifest.read_text(encoding="utf-8")).get("controlled_version")
    except (OSError, ValueError, AttributeError):
        return None
    return version if type(version) is str and _CACHE_EPOCH.fullmatch(version) else None


def _is_html(response):
    return response.headers.get("content-type", "").split(";", 1)[0].strip().lower() == "text/html"


class DeliveryStaticFiles(StaticFiles):
    """HTML每次读取当前入口；其余静态文件每次使用前向本机服务确认，避免沿用旧版本内容。"""
    def __init__(self, *args, cache_epoch=None, **kwargs):
        super().__init__(*args, **kwargs)
        self.cache_epoch = cache_epoch

    def file_response(self, full_path, stat_result, scope, status_code=200):
        # Starlette 用 setdefault 写入 stat 头，这里预先给出的 ETag/Last-Modified 优先，并参与 304 判断。
        headers = {
            "etag": static_etag(stat_result),
            "last-modified": formatdate(max(stat_result.st_mtime, stat_result.st_ctime), usegmt=True),
            "cache-control": "no-cache",
        }
        response = FileResponse(full_path, status_code=status_code, stat_result=stat_result, headers=headers)
        if self.is_not_modified(response.headers, Headers(scope=scope)):
            return NotModifiedResponse(response.headers)
        return response

    def is_not_modified(self, response_headers, request_headers):
        if response_headers.get("content-type", "").split(";", 1)[0].strip().lower() == "text/html":
            return False
        # 不用秒级 Last-Modified 判 304；同秒替换的同尺寸文件也必须比较版本化 ETag。
        validators = request_headers.get("if-none-match", "")
        etag = response_headers.get("etag")
        return bool(etag and any(token.strip().removeprefix("W/") in {etag, "*"}
                                 for token in validators.split(",")))

    async def get_response(self, path, scope):
        response = await super().get_response(path, scope)
        if _is_html(response):
            response.headers.update({"Cache-Control": "no-store, no-cache, must-revalidate, max-age=0",
                                     "Pragma": "no-cache", "Expires": "0"})
            self._clear_stale_cache_once(response, scope)
        return response

    def _clear_stale_cache_once(self, response, scope):
        """旧版浏览器缓存可能长期有效；每个受控版本在顶层页面首次打开时清理一次本站 HTTP 缓存。"""
        if self.cache_epoch is None or response.status_code != 200 or scope.get("method") != "GET":
            return
        request = Headers(scope=scope)
        # 嵌入 iframe 或无法识别请求类型时不清理，避免反复清空宿主页面缓存。
        if request.get("sec-fetch-dest", "").lower() != "document":
            return
        for item in request.get("cookie", "").split(";"):
            name, _, value = item.strip().partition("=")
            if name == CACHE_EPOCH_COOKIE and value == self.cache_epoch:
                return
        response.headers["Clear-Site-Data"] = '"cache"'
        response.set_cookie(CACHE_EPOCH_COOKIE, self.cache_epoch, max_age=365 * 24 * 3600,
                            path="/", httponly=True, samesite="strict")
