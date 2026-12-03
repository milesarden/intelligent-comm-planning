<template>
  <div
    class="map-wrap"
    :class="{ compact, picking, 'readonly-situation': readonlySituation, 'coverage-gray-terrain': grayTerrain && coverageVisible }"
  >
    <!-- 地图本体可直接获得键盘焦点，沿用 OpenLayers 的平移和缩放，不自动抢焦点。 -->
    <div
      ref="host"
      class="map-host"
      tabindex="0"
      role="region"
      @pointerdown.capture="
        if (!readonlySituation) { clearHoverPreview(); startPick(); }
      "
      @pointerleave="
        clearPickHover();
        clearHoverPreview();
        clearCursorStatus();
        cursorPower = null;
      "
      :aria-label="
        readonlySituation ? 'GIS态势地图，可拖动和缩放；移动光标查看节点、设备与覆盖，此页只读' : resourceRead
          ? '资源地图，可拖动、缩放并选择资源或聚合点；方向键平移，加减键缩放'
          : '太行山地区域地图，可拖动、缩放并选择节点；方向键平移，加减键缩放'
      "
    />
    <canvas v-if="gisSurface && radioWaves && !picking" ref="radioWaveCanvas" class="gis-radio-waves" aria-hidden="true" />
    <details v-if="coverageVisible" class="coverage-analysis-controls">
      <summary class="btn small">覆盖分析显示</summary>
      <div class="coverage-analysis-panel">
        <SituationCoverageLegend :overlay="frozenCoverage ?? null" />
        <label><input  :checked="grayTerrain" @change="grayTerrain = ($event.target as HTMLInputElement).checked" type="checkbox" />灰度地形</label>
        <label><input  :checked="analysisLinksVisible" @change="analysisLinksVisible = ($event.target as HTMLInputElement).checked" type="checkbox" />显示规划链路</label>
        <template v-if="coverageAnalysis">
          <span>覆盖透明度 {{ Math.round(coverageAlpha * 100) }}%</span>
          <AppRangeSlider v-model="coverageAlpha" label="覆盖透明度" />
        </template>
        <span>规划链路透明度 {{ Math.round(analysisLinksAlpha * 100) }}%</span>
        <AppRangeSlider v-model="analysisLinksAlpha" label="规划链路透明度" :disabled="!analysisLinksVisible" />
      </div>
    </details>
    <div v-if="coverageAnalysis && cursorPower !== null" class="coverage-point-power">
      栅格预测接收功率 {{ cursorPower.toFixed(1) }} dBm
    </div>
    <GisHoverPreview
      v-if="hoverSummary && hoverPosition"
      :summary="hoverSummary"
      :position="hoverPosition"
      :readonly="readonlySituation"
    />
    <p v-if="terrainRenderError" class="elevation-tile-warning" role="status">
      部分地形瓦片未能加载。
    </p>
    <div
      v-if="picking"
      :key="gisPick?.key"
      class="pick-notice"
      >标绘模式：{{ pickLabel ?? '资源' }}：点击地图选择位置
      <!-- 对象形式绑定保留当次控件闭包，旧 DOM 事件不能转调新会话。 -->
      <label v-if="gisPick"
        ><input
          type="checkbox"
          :checked="gisPick.enabled"
          :disabled="!pickActive"
          v-on="{ change: pickControls.toggle }"
        />位置吸附</label
      >
      <span
        v-if="gisPick && !pickActive"
        role="status"
        >当前不可取点，原输入已保留。</span
      >
      <span
        v-else-if="pickHover"
        role="status"
        >{{ pickTargetLabel(pickHover) }} · 点击使用该位置</span
      >
      <span v-else-if="gisPick?.enabled && pickClustered"
        >聚合站点请放大后吸附，也可直接自由取点。</span
      >
      <button
        class="btn small"
        :disabled="!!gisPick && !pickActive"
        v-on="{ click: pickControls.cancel }"
        >取消取点并返回表单（Esc）</button
      >
    </div>
    <div v-if="!readonlySituation" class="map-caption" :class="{ 'with-terrain': !!terrainBasemap }"
      ><span class="map-dot" /> WGS84
      <span>{{ mapCaption ?? (terrainBasemap?.pyramid ? '分级高程底图' : terrainBasemap ? 'DEM 地形' : gisSurface || resourceRead ? '本地道路底图' : '本地演示地图') }}</span
      ><span v-if="terrainRenderError" role="status" class="terrain-error">部分地形数据未能加载。</span
      ><span
        v-if="showRoads && roadState === 'loading'"
        role="status"
        >当前视口道路加载中</span
      ></div
    >
    <div
      v-if="planningCandidates?.visible && planningCandidates.points.some((row) => row.coordinate)"
      class="candidate-map-legend"
      >候选筛选结论：◇可 可部署 · ◇× 不可部署 · ◇? 未提供</div
    >
    <div
      v-if="deploymentConstraints?.constraints"
      class="deployment-map-legend"
      >输入约束 · {{ deploymentConstraints.label }} · 青色点 / 粉色禁区
      <button
        class="btn small"
        :disabled="!deploymentDrawable"
        @click="fitDeployment"
        >查看部署约束</button
      ></div
    >
    <button
      v-if="!readonlySituation"
      class="map-reset btn small"
      :title="resourceRead ? '返回资源范围' : '显示全部节点'"
      @click="fit"
    >
      <i class="pi pi-expand" />全域
    </button>
    <div
      v-if="!resourceRead && !readonlySituation"
      class="map-watermark"
      >太 行 山 地 区<span>{{
        watermarkCaption ?? (gisSurface ? 'TAIHANG REGION' : 'TAIHANG REGION · DEMO')
      }}</span></div
    >
    <div
      v-if="interferenceGeometryNotice"
      class="map-error" role="alert"
      >{{ uiVisibleText(interferenceGeometryNotice) }}</div>
    <div
      v-if="showRoads && roadState === 'error'"
      class="map-error"
      >本地道路瓦片加载失败；节点仍可浏览，请检查 maps 资源。</div
    >
    <div
      v-if="mockCoverage && coverageShown && ['loading', 'error'].includes(mockCoverageState)"
      class="mock-coverage-notice"
      role="status"
    >
      {{
        mockCoverageState === 'loading'
          ? gisSurface
            ? '场强图加载中…'
            : '教学场强图加载中…'
          : gisSurface
            ? '场强图加载失败。'
            : '教学场强图加载失败。'
      }}
      {{ mockCoverage.contour?.features.length ? '已保留覆盖轮廓。' : '此结果未提供覆盖轮廓。' }}
      <button
        v-if="mockCoverageState === 'error'"
        class="text-link"
        @click="retryMockCoverage"
        >重试场强图</button
      >
    </div>
    <div
      v-if="
        resourceRead &&
        planningOverlay?.coverage &&
        showCoverage &&
        coverageDisplay !== 'contour' &&
        (coverageImage.loading.value ||
          coverageImage.error.value ||
          rasterRenderState === 'loading' ||
          rasterRenderError)
      "
      class="map-error"
      >{{
        uiVisibleText(coverageImage.loading.value || rasterRenderState === 'loading'
          ? '覆盖图层加载中…'
          : coverageImage.error.value || '覆盖 PNG 显示失败')
      }}{{
        planningOverlay.coverage.contour?.features.length
          ? ' 已保留覆盖轮廓。'
          : ' 未提供覆盖轮廓。'
      }}<button
        v-if="!coverageImage.loading.value && rasterRenderState !== 'loading'"
        class="text-link"
        @click="coverageImage.retry()"
        >重试覆盖图片</button
      ></div
    >
    <section
      v-if="linkPopup"
      ref="linkPopupElement"
      class="map-link-popup"
      :style="linkPopupPosition"
      aria-label="地图链路详情"
    >
      <header><strong>链路 {{ linkPopup.id }}</strong><button type="button" class="btn small" aria-label="关闭链路详情" @click="clearLinkPopup">×</button></header>
      <dl>
        <template v-for="row in linkPopup.rows" :key="row.label">
          <dt>{{ row.label }}</dt>
          <dd><i v-if="row.color" class="link-status-swatch" aria-hidden="true" :style="{ backgroundColor: row.color }" />{{ row.value }}</dd>
        </template>
      </dl>
    </section>
    <!-- 展开只改变说明显示，不操作地图或业务图层。 -->
    <div class="map-info-dock">
    <div
      v-if="planningOverlay?.coverage?.rasterPng && !frozenCoverage"
      class="coverage-legend" title="历史图层未提供逐格接收功率"
      ><span>场强 / dBμV/m</span
      ><span
        v-for="c in planningOverlay.coverage.rasterPng.colormap"
        :key="c.value_dbuvm"
        ><b
          :style="{ background: `rgba(${c.rgba[0]},${c.rgba[1]},${c.rgba[2]},${c.rgba[3] / 255})` }"
        />{{ c.value_dbuvm }}</span
      ></div
    >
    <div
      v-if="interferenceProjection"
      class="map-legend"
      ><span>干扰影响 · 模型预测</span><span>{{ interferenceProjection.phase === 'PREVIEW' ? '措施预览' : '措施前' }}</span><span>黄色：冻结干扰源</span><span>灰色：未提供受扰等级</span></div>
    <template v-else-if="frozenNetwork || (!fullScene && planningOverlay?.links)">
      <div
        v-if="topologyShown && (apiLinkLegend || frozenNetwork?.links.length) && (!collapsibleLegend || legendOpen)"
        class="map-legend link-map-legend"
        :class="{ 'collapsible-legend': collapsibleLegend }"
      >
        <MapLinkLegend :title="frozenNetwork ? '冻结方案 · 链路状态（算法预测）' : '规划链路状态'" />
      </div>
    </template>
    <div
      v-else-if="resourceRead && !richScene && (!collapsibleLegend || legendOpen)"
      class="map-legend"
      ><span>数字圆点：资源聚合</span><span><b class="normal" />正常</span
      ><span><b class="warn" />告警 / 生效干扰源</span><span><b class="fault" />故障</span
      ><span><b class="offline" />离线 / 未生效</span><span>？告警未提供</span></div
    >
    <div
      v-else-if="!collapsibleLegend || legendOpen"
      class="map-legend mock-legend"
      :class="{ 'collapsible-legend': collapsibleLegend, 'gis-legend': gisLegend }"
    >
      <template
        v-if="deviceCoverageActive && coverageShown && (!gisLayers || visibleDevices.length)"
      >
        <span>{{ gisSurface ? '设备覆盖' : '设备覆盖 · Mock 教学示意' }}</span>
        <span
          v-for="row in visibleDevices"
          :key="row.sample.snapshotId"
          ><i
            class="link-key"
            :style="{ borderTopColor: row.sample.color }"
          />{{ row.sample.deviceId }} ·
          {{ row.representation === 'heatmap' ? '热力图' : '场强图' }}</span
        >
        <span
          v-for="(color, index) in deviceLegendRaster?.colormap ?? []"
          :key="color.value_dbuvm"
          ><b
            :style="{
              background: `rgba(${color.rgba[0]},${color.rgba[1]},${color.rgba[2]},${color.rgba[3] / 255})`,
            }"
          />{{ ['弱', '中', '强'][index] }} {{ color.value_dbuvm }} dBμV/m</span
        >
        <span v-if="!gisLegend">紫：本设备盲区 · 灰：未计算</span>
        <span v-if="!gisLegend">重叠色不代表合成场强</span>
      </template>
      <template v-if="mockCoverage?.rasterPng && coverageShown">
        <span>{{ gisSurface ? '场强图 / dBμV/m' : 'Mock 教学场强图 / dBμV/m' }}</span>
        <span
          v-for="(color, index) in mockCoverage.rasterPng.colormap"
          :key="color.value_dbuvm"
          ><b
            :style="{
              background: `rgba(${color.rgba[0]},${color.rgba[1]},${color.rgba[2]},${color.rgba[3] / 255})`,
            }"
          />{{ ['弱', '中', '强'][index] }} {{ color.value_dbuvm }}</span
        >
        <span v-if="!gisLegend">盲区 / 未计算区域保留</span>
      </template>
      <!-- GIS 只解释可见图层的符号；其他页面沿用原图例和文案。 -->
      <template v-if="!gisLegend || gisStatusLegend">
        <span><b class="normal" />正常</span><span><b class="warn" />正常＋告警</span
        ><span><b class="fault" />故障</span><span><b class="offline" />离线</span>
      </template>
      <span
        v-if="coverageLegend && !gisLegend"
        class="region-key"
        >▱ 覆盖 / 盲区 / 未计算</span
      >
      <span
        v-for="item in gisCoverageAreas"
        :key="item.label"
        ><i
          class="area-key"
          :style="{ background: item.fill, borderColor: item.stroke }"
        />{{ item.label }}</span
      >
      <span v-if="illustrationLegend"
        ><i
          v-if="gisLegend"
          class="area-key"
          style="background: #ed67883b; border-color: #ef7e98"
        />{{ gisLegend ? '影响示意' : '▱ 原有影响示意区域' }}</span
      >
      <span v-if="gisLegend && visibleStationLegend"
        ><i
          class="cluster-key station-cluster"
          aria-hidden="true"
          >n</i
        >站点聚合（个）</span
      >
      <span v-else-if="!gisLegend && devicePointFrame && showNodes">站点参考圆点：节点数</span>
      <template v-if="devicePointFrame && devicePointSummary.count">
        <span
          v-if="devicePointSummary.HF"
          :style="{ opacity: devicePointFrame.settings.HF.opacity }"
          >◇ 短波设备 HF</span
        >
        <span
          v-if="devicePointSummary.VUHF"
          :style="{ opacity: devicePointFrame.settings.VUHF.opacity }"
          >□ 超短波设备 VUHF</span
        >
        <span v-if="gisLegend"
          ><i
            class="cluster-key device-cluster"
            aria-hidden="true"
            >n</i
          >设备聚合（台）</span
        >
        <template v-else
          ><span>设备聚合数字：台数 · 点击查看清单</span
          ><span>设备状态独立于站点，告警为附加标记</span></template
        >
        <span
          v-if="
            gisLegend &&
            devicePointFrame.points.some((point) => point.status === null || point.alert === null)
          "
          ><b :style="{ background: GIS_DEVICE_COLORS.UNKNOWN }" />状态／告警未提供</span
        >
      </template>
      <!-- 链路线段与节点圆点分开展示，图例随已有图层开关显隐。 -->
      <template v-if="topologyShown && (links.length || planningOverlay?.links?.length)">
        <span v-if="topologySimplified && !gisLegend">拓扑已简化</span>
        <MapLinkLegend />
      </template>
      <span v-if="showCandidates && candidateWorkset?.length"
        ><i class="link-key candidate" />候选链路 · 非当前评估</span
      >
      <template v-if="interferences.length && showInterferences">
        <template v-if="gisLegend"
          ><span v-if="interferences.some((source) => source.active)"
            ><i
              class="source-key"
              style="background: #e4a859"
            />干扰源</span
          ><span v-if="interferences.some((source) => !source.active)"
            ><i
              class="source-key"
              style="background: #6b7c91"
            />未生效干扰源</span
          ></template
        >
        <span v-else>● 干扰源点位</span>
      </template>
      <span v-if="gisLegend && manualStationLegend"><i class="manual-key" />人工站点</span>
      <span v-else-if="!gisLegend && resourceMarkers">金色外框：手工站点</span>
      <span v-if="demands.length && showDemands"
        ><i
          v-if="gisLegend"
          class="link-key demand-key"
        />{{ gisLegend ? '任务需求' : '┄ 任务需求' }}</span
      >
      <template v-if="diagnosisLinkStates">
        <span v-for="(status, key) in DIAGNOSIS_LINK_STYLES" :key="key">
          <i class="link-key" :style="{ borderTopColor: status.color, borderTopWidth: `${status.width}px` }" />诊断 · {{ status.label }}
        </span>
      </template>
      <!-- 注入场景图例与设备运行状态、影响等级各自表达。 -->
      <template v-if="diagnosisFaults.length"
        ><span
          v-for="item in diagnosisFaultTypes"
          :key="item.type"
          :style="{ color: item.color }"
          >{{ item.glyph }} 场景注入 · {{ item.label }}</span
        ></template
      >
      <span v-if="interferenceImpact && !gisLayers">干扰：严重 / 中等 / 轻微</span>
      <span v-if="interferenceRegionLegend"
        >{{ gisLayers ? '干扰分析区域' : '干扰影响区域' }}：<b
          :style="{ background: interferenceRegionColors.SEVERE }"
        />严重 / <b :style="{ background: interferenceRegionColors.MODERATE }" />中等 /
        <b :style="{ background: interferenceRegionColors.MINOR }" />轻微</span
      >
      <template v-if="interferenceObjectsLegend">
        <template v-if="gisLegend"
          ><span
            v-for="(color, level) in interferenceColors"
            :key="level"
            ><i
              class="impact-key"
              :style="{ borderColor: color, background: color + '40' }"
            />受扰 · {{ { SEVERE: '严重', MODERATE: '中等', MINOR: '轻微' }[level] }}</span
          ></template
        >
        <span v-else>受扰对象：严重 / 中等 / 轻微</span>
      </template>
      <span v-if="diagnosisRegions.length && !gisLayers">影响：严重 / 一般 / 轻微</span>
      <span v-if="diagnosisPaths.length && diagnosisShown">青色箭头：故障传播方向</span>
      <span
        v-for="item in diagnosisLegend"
        :key="item.level ?? 'unknown'"
        ><b :style="{ background: item.color }" />诊断影响区域 · {{ item.label }}</span
      >
    </div>
    <SituationCoverageLegend v-if="coverageAnalysis && (!collapsibleLegend || legendOpen)" class="map-coverage-power-legend" :overlay="frozenCoverage ?? null" />
    <button
      v-if="collapsibleLegend && (fullScene || readonlySituation || frozenNetwork || (apiLinkLegend && topologyShown))"
      type="button"
      class="map-legend-toggle btn small"
      :aria-expanded="legendOpen"
      :aria-label="legendOpen ? '收起地图图例' : '展开地图图例'"
      @click="legendOpen = !legendOpen"
      ><i class="pi pi-list" />图例<i
        class="pi"
        :class="legendOpen ? 'pi-angle-down' : 'pi-angle-up'"
    /></button>
      <div class="map-status-line">
    <div class="map-cursor-status" role="group" aria-label="光标经纬度与海拔">
      <span>经度 <b>{{ cursorStatus?.coordinate[0].toFixed(6) ?? '—' }}</b><span v-if="cursorStatus">°</span></span>
      <span>纬度 <b>{{ cursorStatus?.coordinate[1].toFixed(6) ?? '—' }}</b><span v-if="cursorStatus">°</span></span>
      <span>海拔 <b>{{ cursorStatus?.metres == null ? '—' : cursorStatus.metres.toLocaleString('zh-CN') + ' m' }}</b></span>
    </div>
    <div v-if="readonlySituation" class="situation-area-caption">规划区域为120kmx120km</div>
      </div>
    </div>
  </div>
</template>
<script setup lang="ts">
import { uiVisibleText } from '../services/ui-copy';
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { unByKey } from 'ol/Observable';
import type { EventsKey } from 'ol/events';
import type {
  GisPickContext,
  GisPickResult,
  GisPickTarget,
  GisPickToggle,
} from '../types/gis-pick';
import {
  createPickHighlight,
  nearestPickTarget,
  pickTargetLabel,
  renderedPickTargets,
  validPickCoordinate,
} from '../maps/gis-pick';
import { splitGisRegions, type GisResultLayerSettings } from '../maps/gis-result-layers';
import { createGisDeviceLayer } from '../maps/gis-device-layers';
import GisHoverPreview from './GisHoverPreview.vue';
import { situationAreaExtent } from '../maps/situation-area';
import { collectRadioWaveAnchors, createRadioWaveOverlay, visibleRadioWavePoints } from '../maps/gis-radio-waves';
import {
  gisHoverSummary,
  gisHoverPlacement,
  type GisHoverContext,
  type GisHoverSummary,
} from '../maps/gis-hover';
import { createPlanningCandidateLayer } from '../maps/planning-candidate-layers';
import { createDeploymentConstraintLayer } from '../maps/deployment-constraint-layers';
import type { DeploymentConstraintFrame } from '../types/deployment-constraints';
import type { CandidateMapFrame, CandidateSelection } from '../types/planning-candidates';
import { candidateEndpoints, candidateLinkLayer } from '../maps/candidate-link-layers';
import type { CandidateLink } from '../types/candidate-link';
import {
  GIS_DEVICE_COLORS,
  gisDeviceSummary,
  type GisDeviceMapFrame,
} from '../maps/gis-device-display';
import MapLinkLegend from './MapLinkLegend.vue';
import { createFaultPulse, shouldDisplayLink, type LinkDisplayState } from '../maps/link-display';
import type { InterferenceImpact } from '../types/interference';
import {
  interferenceImpactLayers,
  interferenceRegionColors,
  interferenceColors,
} from '../maps/interference-layers';
import Map from 'ol/Map';
import { guardMapDrag } from '../maps/map-drag-release';
import View from 'ol/View';
import Feature from 'ol/Feature';
import LineString from 'ol/geom/LineString';
import VectorLayer from 'ol/layer/Vector';
import VectorSource from 'ol/source/Vector';
import { mapLinkSummary } from '../maps/link-summary';
import { DIAGNOSIS_LINK_STYLES, type DiagnosisLinkStates } from '../config/link-status';
import ImageLayer from 'ol/layer/Image';
import ImageStatic from 'ol/source/ImageStatic';
import TileLayer from 'ol/layer/Tile';
import XYZ from 'ol/source/XYZ';
import { createXYZ } from 'ol/tilegrid';
import { transformExtent } from 'ol/proj';
import { intersects } from 'ol/extent';
import { createElevationSampler } from '../services/elevation-pyramid';
import type { TerrainBasemap } from '../services/terrain-basemap';
import { defaults, ScaleLine } from 'ol/control';
import { boundingExtent } from 'ol/extent';
import { resourceReadLayer, resourceViewport } from '../maps/resource-read-layers';
import { Style, Stroke, Circle as CircleStyle } from 'ol/style';
import { planningApiLayer, type PlanningMapOverlay } from '../maps/planning-api-layers';
import { gisPlanLayer } from '../maps/gis-plan-layers';
import { interferenceWorkbenchDisplayLayers, workbenchCoordinates, workbenchMapKey } from '../maps/interference-workbench-layers';
import type { MapProjection } from '../types/interference-workbench';
import type { GisNetwork } from '../types/gis-plan';
import { coverageLayers, type CoverageImageState } from '../maps/coverage-layers';
import {
  createMockCoverageLayers,
  type MockCoverageDisplay,
  type MockCoverageState,
} from '../maps/mock-coverage-layers';
import type { CoverageDisplay, PlanningCoverage } from '../types/coverage';
import type { FrozenCoverageOverlay } from '../types/frozen-coverage';
import SituationCoverageLegend from './SituationCoverageLegend.vue';
import AppRangeSlider from './AppRangeSlider.vue';
import { frozenCoverageLayer, frozenCoverageDeviceLayer, interferenceDifferenceLayer } from '../maps/frozen-coverage-layers';
import { createGisDeviceStatusLayer, observeGisDeviceStatusRender, type GisDeviceStatusOverlay, type GisDeviceStatusRender } from '../maps/gis-device-status-layer';
import type { DeviceCoverageOverlay } from '../types/device-coverage';
import { createDeviceCoverageLayers } from '../maps/device-coverage-layers';
import { usePlanningCoverage } from '../composables/usePlanningCoverage';
import type {
  Bounds,
  ResourceMapCluster,
  ResourceMapFrame,
  ResourceMapPoint,
} from '../types/resource-read';
import type {
  Station,
  NetworkLink,
  MapRegion,
  Device,
  Coordinate,
  InterferenceSource,
} from '../types/domain';
import type { DiagnosisPropagationPath, DiagnosisRegion, FaultInput } from '../types/diagnosis';
import {
  diagnosisFaultLayer,
  diagnosisRegionLayer,
  diagnosisPropagationLayer,
} from '../maps/diagnosis-layers';
import { diagnosisFaultTypes } from '../services/diagnosis-display';
import { interferenceLayer, resourcePickLayer } from '../maps/resource-layers';
import type { RoadState } from '../maps/road-layers';
import type { PlanningDemand } from '../types/planning';
import {
  roadLayer,
  nodeLayer,
  linkLayer,
  regionLayer,
  projectCoordinate,
  unprojectCoordinate,
  demandLayer,
} from '../maps/layers';

const props = withDefaults(
  defineProps<{
    stations: Station[];
    resourceRead?: boolean;
    readonlySituation?: boolean;
    terrainBasemap?: TerrainBasemap | null;
    // 公共资源底层可与完整 GIS 图层组合，编辑/冻结网络自行提供底层。
    richScene?: boolean;
    // GIS 文案作用域独立于分页渲染能力，其他地图维持原展示。
    gisSurface?: boolean;
    // 像素级装饰波弧，不表示传播距离、真实覆盖或运行状态。
    radioWaves?: boolean;
    // 诊断可独立指定中性文案，其他地图调用沿用默认展示。
    mapCaption?: string;
    watermarkCaption?: string;
    // 显式接入资源视图；共用地图的其他调用默认不启用。
    hoverPreview?: GisHoverContext;
    planningOverlay?: PlanningMapOverlay | null;
    frozenNetwork?: GisNetwork | null;
    frozenDeviceStatus?: GisDeviceStatusOverlay | null;
    interferenceProjection?: MapProjection | null;
    planningCandidates?: CandidateMapFrame;
    deploymentConstraints?: DeploymentConstraintFrame | null;
    coverageDisplay?: CoverageDisplay;
    frozenCoverage?: FrozenCoverageOverlay | null;
    comparisonCoverage?: readonly FrozenCoverageOverlay[];
    frozenCoverageVisible?: boolean;
    mockCoverage?: PlanningCoverage;
    mockCoverageDisplay?: MockCoverageDisplay;
    deviceCoverageActive?: boolean;
    deviceCoverages?: DeviceCoverageOverlay[];
    deviceCoverageDisplay?: MockCoverageDisplay;
    planningContext?: 'gis' | 'planning';
    resourceFrame?: ResourceMapFrame | null;
    resourceBounds?: Bounds;
    resourceSelectedKind?: string;
    interferenceImpact?: InterferenceImpact | null;
    interferences?: InterferenceSource[];
    showInterferences?: boolean;
    selectedInterferenceId?: string;
    picking?: boolean;
    gisPick?: GisPickContext;
    pickLabel?: string;
    pickPreview?: Coordinate;
    resourceMarkers?: boolean;
    links?: NetworkLink[];
    candidateWorkset?: CandidateLink[];
    candidateStations?: Station[];
    selectedCandidateLinkId?: string;
    regions?: MapRegion[];
    selectedId?: string;
    selectedLinkId?: string;
    selectLinks?: boolean;
    diagnosisFaults?: FaultInput[];
    diagnosisLinkStates?: DiagnosisLinkStates;
    diagnosisRegions?: DiagnosisRegion[];
    diagnosisPaths?: DiagnosisPropagationPath[];
    diagnosisDevices?: Device[];
    demands?: PlanningDemand[];
    selectedDemandId?: string;
    showDemands?: boolean;
    highlightStationIds?: string[];
    highlightLinkIds?: string[];
    showRoads?: boolean;
    showNodes?: boolean;
    showLinks?: boolean;
    topologyOpacity?: number;
    showCoverage?: boolean;
    gisResultLayers?: GisResultLayerSettings;
    gisDeviceFrame?: GisDeviceMapFrame;
    showCandidates?: boolean;
    opacity?: number;
    compact?: boolean;
    // 显式接入后才收起图例，其他地图调用维持原显示方式。
    collapsibleLegend?: boolean;
  }>(),
  {
    resourceRead: false,
    terrainBasemap: null,
    richScene: false,
    radioWaves: true,
    resourceFrame: null,
    planningOverlay: null,
    frozenNetwork: null,
    interferenceProjection: null,
    planningContext: 'planning',
    coverageDisplay: 'auto',
    mockCoverageDisplay: 'auto',
    deviceCoverageActive: false,
    deviceCoverages: () => [],
    deviceCoverageDisplay: 'auto',
    interferenceImpact: null,
    interferences: () => [],
    showInterferences: true,
    picking: false,
    resourceMarkers: false,
    links: () => [],
    regions: () => [],
    demands: () => [],
    showDemands: true,
    highlightStationIds: () => [],
    highlightLinkIds: () => [],
    selectLinks: false,
    diagnosisFaults: () => [],
    diagnosisRegions: () => [],
    diagnosisPaths: () => [],
    diagnosisDevices: () => [],
    showRoads: false,
    showNodes: true,
    showLinks: true,
    showCoverage: true,
    frozenCoverageVisible: undefined,
    showCandidates: false,
    opacity: 0.8,
    collapsibleLegend: false,
  },
);
const emit = defineEmits<{
  selectFrozenNode: [id: string];
  selectFrozenLink: [id: string];
  selectFrozenDemand: [id: string];
  selectFrozenDevice: [id: string];
  deviceStatusRendered: [value: GisDeviceStatusRender];
  selectPlanningCandidate: [selection: CandidateSelection];
  gisPick: [result: GisPickResult];
  gisPickCancel: [key: string];
  gisPickToggle: [event: GisPickToggle];
  selectCandidateLink: [id: string];
  selectDevice: [id: string, version: number];
  selectDeviceCluster: [ids: string[], version: number];
  viewport: [bbox: Bounds, zoom: number];
  deviceCoverageState: [snapshotId: string, state: MockCoverageState];
  selectResource: [point: ResourceMapPoint];
  selectCluster: [cluster: ResourceMapCluster];
  selectDemand: [id: string];
  pick: [coordinate: Coordinate];
  cancelPick: [];
  selectInterference: [id: string];
  select: [id: string];
  selectLink: [id: string];
  selectFault: [type: FaultInput['objectType'], id: string];
}>();
const host = ref<HTMLDivElement>();
const radioWaveCanvas = ref<HTMLCanvasElement>();
const interferenceGeometryNotice = ref('');
const readClicks = new WeakMap<object, string>();
let readPress = '';
// 在原生按下事件中捕获来源，避免延迟 singleclick 选中切换后的网络。
function captureReadPress() { readPress = readOwner(); }
function readOwner() {
  if (props.interferenceProjection) return workbenchMapKey(props.interferenceProjection);
  const source = props.frozenNetwork?.identity;
  return source ? `${source.task_id}:${source.plan_id}:${source.snapshot_id}` : '';
}
const legendOpen = ref(false);
// 普通 GIS 传入设备实例，站点参考点继续使用独立图层。
const devicePoints = createGisDeviceLayer();
const statusDevices = createGisDeviceStatusLayer();
let releaseStatusRender: (() => void) | undefined;
function updateStatusDevices() {
  const frame = statusDevices.update(props.frozenNetwork, props.interferenceProjection ? null : props.frozenDeviceStatus);
  if (map && !fullScene.value && props.frozenNetwork && !props.interferenceProjection && frame) {
    if (!map.getLayers().getArray().includes(statusDevices.layer)) map.addLayer(statusDevices.layer);
  } else if (map?.getLayers().getArray().includes(statusDevices.layer)) map.removeLayer(statusDevices.layer);
}
// 候选有独立图层和事件身份，选择/筛选只更新本层。
const planningCandidatePoints = createPlanningCandidateLayer();
// 输入约束有独立生命周期；地图操作只调整显示范围。
const deploymentLayer = createDeploymentConstraintLayer(),
  deploymentDrawable = ref(false);
function updateDeployment() {
  deploymentLayer.update(props.deploymentConstraints);
  deploymentDrawable.value = !!deploymentLayer.extent();
}
function fitDeployment() {
  const extent = deploymentLayer.extent();
  if (pickAlive && props.deploymentConstraints && extent)
    map?.getView().fit(extent, { padding: [70, 70, 70, 70], maxZoom: 14, duration: 250 });
}
type CandidatePress = Pick<CandidateSelection, 'owner' | 'epoch'>;
let candidatePress: CandidatePress | undefined;
const candidateClicks = new WeakMap<object, CandidatePress>();
// 仅按展示上下文选择图例，不按 Mock／HTTP 分流。
const fullScene = computed(() => !props.resourceRead || props.richScene);
const apiLinkLegend = computed(() => !fullScene.value && !!props.planningOverlay?.links?.length);
const gisLegend = computed(() => !!props.gisSurface && fullScene.value);
const visibleStationLegend = computed(() => props.showNodes && props.stations.length > 0);
const gisStatusLegend = computed(
  () => visibleStationLegend.value || devicePointSummary.value.count > 0,
);
const manualStationLegend = computed(
  () =>
    (props.resourceMarkers &&
      visibleStationLegend.value &&
      props.stations.some((station) => station.origin === 'MANUAL')) ||
    !!devicePointFrame.value?.points.some((point) => point.manualStation),
);
const devicePointFrame = computed(() => (fullScene.value ? props.gisDeviceFrame : undefined));
const devicePointSummary = computed(() => {
  const frame = devicePointFrame.value;
  return gisDeviceSummary(frame?.points.filter(point => frame.settings[point.deviceClass].opacity > 0) ?? []);
});
// GIS 区域控制独立接入，其他页面继续使用共用显隐设置。
const gisLayers = computed(() => (fullScene.value ? props.gisResultLayers : undefined));
// 显式接入拓扑透明度后，链路与高亮使用同一显示偏好。
const topologyEnabled = computed(() => fullScene.value && props.topologyOpacity !== undefined);
const topologyShown = computed(
  () => props.showLinks && (!topologyEnabled.value || props.topologyOpacity! > 0),
);
const impactObjectCounts = ref({ nodes: 0, links: 0 });
const interferenceObjectsLegend = computed(
  () =>
    gisLayers.value &&
    (topologyEnabled.value
      ? impactObjectCounts.value.nodes > 0 ||
        (topologyShown.value && impactObjectCounts.value.links > 0)
      : !!(props.interferenceImpact?.nodes.length || props.interferenceImpact?.links.length)),
);
const coverageSetting = computed(
  () => gisLayers.value?.coverage ?? { visible: props.showCoverage, opacity: props.opacity },
);
const coverageShown = computed(
  () => coverageSetting.value.visible && (!gisLayers.value || coverageSetting.value.opacity > 0),
);
const visibleDevices = computed(() =>
  props.deviceCoverages.filter((row) => row.visible && (!gisLayers.value || row.opacity > 0)),
);
const deviceLegendRaster = computed(() => {
  const row = (gisLayers.value ? visibleDevices.value : props.deviceCoverages)[0];
  return row?.representation === 'heatmap' ? row.sample.heatmapPng : row?.sample.coverage.rasterPng;
});
// 只列当前显示的已有覆盖区域，色块沿用对应图层的固定样式，不推算场强。
const gisCoverageAreas = computed(() => {
  if (!gisLegend.value || !coverageShown.value) return [];
  if (props.deviceCoverageActive)
    return [
      { kind: 'blind', label: '设备盲区', fill: '#b26aa844', stroke: '#b26aa8' },
      { kind: 'uncalculated', label: '未计算', fill: '#79839633', stroke: '#798396' },
    ].filter((item) =>
      visibleDevices.value.some((row) =>
        row.sample.regions.some((region) => region.kind === item.kind),
      ),
    );
  if (props.mockCoverage)
    return [
      { kind: 'blind', label: '盲区', fill: '#a75e8055', stroke: '#a75e80' },
      { kind: 'uncalculated', label: '未计算', fill: '#79839644', stroke: '#798396' },
    ].filter((item) =>
      props.mockCoverage?.contour?.features.some(
        (feature) => feature.properties.level === item.kind,
      ),
    );
  return [
    { kind: 'coverage', label: '覆盖区域', fill: '#249db91c', stroke: '#469dba99' },
    { kind: 'blind', label: '盲区', fill: '#d6a25223', stroke: '#b1935b' },
    { kind: 'uncalculated', label: '未计算', fill: '#73839d16', stroke: '#667a96' },
  ].filter((item) => props.regions.some((region) => region.kind === item.kind));
});
const coverageLegend = computed(
  () =>
    !gisLayers.value ||
    (coverageShown.value &&
      (props.deviceCoverageActive
        ? visibleDevices.value.length > 0
        : !!props.mockCoverage || splitGisRegions(props.regions).coverage.length > 0)),
);
const illustrationLegend = computed(
  () =>
    gisLayers.value?.illustration.visible &&
    gisLayers.value.illustration.opacity > 0 &&
    splitGisRegions(props.regions).illustration.length > 0,
);
const interferenceLegend = computed(
  () =>
    gisLayers.value?.interference.visible &&
    gisLayers.value.interference.opacity > 0 &&
    !!props.interferenceImpact?.regions.length,
);
// 区域图例与实际渲染共用色表；共用预览沿用原覆盖开关和透明度。
const interferenceRegionLegend = computed(
  () =>
    interferenceLegend.value ||
    (!gisLayers.value &&
      props.showCoverage &&
      props.opacity > 0 &&
      !!props.interferenceImpact?.regions.length),
);
// 诊断页未传 GIS 设置时沿用原区域语义；GIS 的零透明度同时隐藏区域与图例。
const diagnosisSetting = computed(
  () => gisLayers.value?.diagnosis ?? { visible: true, opacity: props.opacity },
);
const diagnosisShown = computed(
  () => diagnosisSetting.value.visible && (!gisLayers.value || diagnosisSetting.value.opacity > 0),
);
const diagnosisLegend = computed(() =>
  gisLayers.value && diagnosisShown.value
    ? [
        { level: 'SEVERE', label: '严重', color: '#ef8799' },
        { level: 'MODERATE', label: '一般', color: '#efc16b' },
        { level: 'MINOR', label: '轻微', color: '#72c5df' },
        { level: null, label: '未提供等级', color: '#b8c4d5' },
      ].filter((item) => props.diagnosisRegions.some((region) => region.level === item.level))
    : [],
);
// 设备图层独立收集加载状态，单台失败不影响其他样例。
const deviceLayers = createDeviceCoverageLayers((id, state) =>
  emit('deviceCoverageState', id, state),
);
const roadState = ref<RoadState>('idle');
// HTTP 图片取得后仍需等待地图解码；失败时保留同一图层供轮廓回退。
const rasterRenderState = ref<CoverageImageState>('idle');
const rasterRenderError = computed(() => rasterRenderState.value === 'error');
const mockCoverageState = ref<MockCoverageState>('idle');
const topologySimplified = ref(false);
const linkDisplay: LinkDisplayState = { zoom: 9, faultDimmed: false };
let renderedLinks: ReturnType<typeof linkLayer> | null = null;
let renderedCandidates: ReturnType<typeof candidateLinkLayer> | null = null;
let renderedImpactLinks: ReturnType<typeof interferenceImpactLayers>['linkObjects'];
let faultPulse: ReturnType<typeof createFaultPulse> | null = null;
let mockCoverageLayers: ReturnType<typeof createMockCoverageLayers> | null = null;
let mockCoverageKey: PlanningCoverage | undefined;
const coverageImage = usePlanningCoverage(
  () => props.planningOverlay?.coverage,
  () => props.planningOverlay?.snapshotId,
  () => props.planningContext,
);
let map: Map | undefined;
let releaseDragGuard: (() => void) | undefined;
let radioWaveOverlay: ReturnType<typeof createRadioWaveOverlay> | undefined;
let radioWaveRenderListener: EventsKey | undefined;
function refreshRadioWavePoints() {
  if (!map || !radioWaveOverlay) return;
  const size = map.getSize() ?? [0, 0];
  // Existing source/layer events already schedule normal OL rendering. Read only
  // those layers; never build an animation network from unrendered props.
  const layers = map.getLayers?.().getArray() ?? [];
  const anchors = collectRadioWaveAnchors(layers, {
    frozenNetwork: !fullScene.value && !props.interferenceProjection ? props.frozenNetwork : null,
    interferenceProjection: !fullScene.value ? props.interferenceProjection : null,
    stations: fullScene.value ? props.stations : [],
    deviceFrame: devicePointFrame.value,
    resourceFrame: props.resourceRead && (!props.frozenNetwork || fullScene.value) && !props.interferenceProjection ? props.resourceFrame : null,
    planningOverlay: !fullScene.value ? props.planningOverlay : null,
    interferences: props.interferences,
  }, map.getView().getResolution() ?? 1, map.getView().getZoom() ?? 0);
  const points = typeof map.getPixelFromCoordinate === 'function'
    ? visibleRadioWavePoints(anchors, coordinate => map!.getPixelFromCoordinate(coordinate), size) : [];
  radioWaveOverlay.update(points, size);
}
function stopRadioWaves() {
  if (radioWaveRenderListener) unByKey(radioWaveRenderListener);
  radioWaveRenderListener = undefined;
  radioWaveOverlay?.dispose();
  radioWaveOverlay = undefined;
}
function syncRadioWaves() {
  stopRadioWaves();
  if (!map || !props.gisSurface || !props.radioWaves || props.picking || !radioWaveCanvas.value) return;
  radioWaveOverlay = createRadioWaveOverlay(radioWaveCanvas.value);
  radioWaveRenderListener = map.on('postrender', refreshRadioWavePoints);
  refreshRadioWavePoints();
}
const hoverSummary = ref<GisHoverSummary | null>(null),
  hoverPosition = ref<ReturnType<typeof gisHoverPlacement> | null>(null);
let hoverTimer: ReturnType<typeof setTimeout> | undefined,
  hoverSerial = 0,
  hoverKey = '';
let hoverAlive = true;
const hoverViewListeners: EventsKey[] = [];
const hoverEnabled = computed(() => !!props.hoverPreview && !props.picking);
const linkPopup = ref<ReturnType<typeof mapLinkSummary>>(null);
const linkPopupElement = ref<HTMLElement>();
const linkPopupPosition = ref<Record<string, string>>({});
const linkOutline = new VectorLayer({
  source: new VectorSource<Feature<LineString>>(),
  zIndex: 70,
});
let linkPopupAnchor: number[] | undefined;
function clearLinkPopup() {
  if (linkPopup.value) map?.removeLayer(linkOutline);
  linkPopup.value = null;
  linkPopupAnchor = undefined;
  linkOutline.getSource()?.clear();
}
function positionLinkPopup() {
  if (!linkPopupAnchor || !map || !host.value || !linkPopupElement.value) return;
  const pixel = map.getPixelFromCoordinate(linkPopupAnchor);
  const { clientWidth, clientHeight } = host.value;
  const { offsetWidth, offsetHeight } = linkPopupElement.value;
  const inMap = pixel && pixel[0] >= 0 && pixel[0] <= clientWidth && pixel[1] >= 0 && pixel[1] <= clientHeight;
  if (!inMap) {
    linkPopupPosition.value = { visibility: 'hidden' };
    return;
  }
  const left = Math.max(8, Math.min(pixel[0] + 12, clientWidth - offsetWidth - 8));
  const top = Math.max(8, Math.min(pixel[1] - offsetHeight - 12, clientHeight - offsetHeight - 8));
  linkPopupPosition.value = { left: `${left}px`, top: `${top}px` };
}
function showLinkPopup(feature: Feature, coordinate: number[]) {
  const geometry = feature.getGeometry();
  if (!(geometry instanceof LineString) || !coordinate?.every(Number.isFinite)) return false;
  const summary = mapLinkSummary(feature, props.diagnosisLinkStates?.[feature.get('objectId')]);
  if (!summary) return false;
  clearHoverPreview();
  linkPopup.value = summary;
  linkPopupAnchor = geometry.getClosestPoint(coordinate);
  linkPopupPosition.value = { visibility: 'hidden' };
  const source = linkOutline.getSource();
  source?.clear();
  const selected = new Feature(geometry.clone());
  const lineDash = summary.dash ? [7, 5] : undefined;
  selected.setStyle([
    new Style({ stroke: new Stroke({ color: '#e8f4ff', width: 8, lineDash, lineCap: 'butt' }) }),
    new Style({ stroke: new Stroke({ color: summary.color, width: 4, lineDash, lineCap: 'butt' }) }),
  ]);
  source?.addFeature(selected);
  map?.addLayer(linkOutline);
  void nextTick(positionLinkPopup);
  return true;
}
function clearHoverPreview() {
  hoverSerial++;
  clearTimeout(hoverTimer);
  hoverTimer = undefined;
  hoverKey = '';
  hoverSummary.value = null;
  hoverPosition.value = null;
}
function previewAt(pixel: number[]) {
  if (!hoverAlive || !map || !hoverEnabled.value || !props.hoverPreview) return null;
  return (
    map.forEachFeatureAtPixel(pixel, (feature) => {
      const kind = feature.get('kind');
      if(kind==='interference-source')return gisHoverSummary(feature,{context:props.hoverPreview!,stations:[],frozenInterferences:props.interferences})||undefined;
      if(kind==='frozen-plan-node')return gisHoverSummary(feature,{context:props.hoverPreview!,stations:[],frozenNetwork:props.frozenNetwork})||undefined;
      // 只命中当前可见资源点；业务层不借当前资源补出悬浮信息。
      if (kind === 'gis-device-cluster') {
        return (
          gisHoverSummary(feature, {
            context: props.hoverPreview!,
            stations: props.stations,
            devices: devicePointFrame.value,
            deviceTarget: devicePoints.pick(feature as Feature),
          }) || undefined
        );
      }
      if (kind === 'resource-read-point' || kind === 'resource-read-cluster' || !kind)
        return (
          gisHoverSummary(feature, {
            context: props.hoverPreview!,
            stations: props.stations,
            devices: devicePointFrame.value,
            resources: props.resourceFrame,
          }) || undefined
        );
      return undefined;
    }) ?? null
  );
}
function moveHoverPreview(pixel: number[], dragging: boolean) {
  if (dragging || !hoverEnabled.value) {
    clearHoverPreview();
    return;
  }
  const summary = previewAt(pixel),
    size = map?.getSize();
  if (!summary || !size || size[0] < 40 || size[1] < 40) {
    clearHoverPreview();
    return;
  }
  hoverPosition.value = gisHoverPlacement(pixel, size);
  if (hoverKey === summary.key) return;
  clearHoverPreview();
  hoverKey = summary.key;
  hoverPosition.value = gisHoverPlacement(pixel, size);
  const token = hoverSerial,
    owner = props.hoverPreview?.key;
  // 延迟仅保留同一对象；切来源、移出或卸载后旧回调不可重新显示。
  hoverTimer = setTimeout(() => {
    if (
      hoverAlive &&
      token === hoverSerial &&
      hoverEnabled.value &&
      owner === props.hoverPreview?.key
    ) {
      hoverSummary.value = summary;
    }
  }, 200);
}
watch([() => props.hoverPreview, () => props.picking], clearHoverPreview, {
  deep: true,
  flush: 'sync',
});
const pickHighlight = createPickHighlight(),
  pickHover = ref<GisPickTarget>();
const pickEpoch = ref(0),
  pickClustered = ref(false);
let pickAlive = true,
  pickNodes: ReturnType<typeof nodeLayer> | undefined,
  pickSources: ReturnType<typeof interferenceLayer> | undefined;
let pickClusterListener: EventsKey | undefined;
const pickViewListeners: EventsKey[] = [];
function clearPickHover() {
  pickEpoch.value++;
  pickHover.value = undefined;
  pickHighlight.update();
}
const pickActive = computed(
  () => pickAlive && fullScene.value && props.picking && props.gisPick?.active,
);
const pickControls = computed(() => {
  const key = props.gisPick?.key,
    epoch = pickEpoch.value;
  const valid = () =>
    pickAlive && pickActive.value && key === props.gisPick?.key && epoch === pickEpoch.value;
  return {
    cancel: () => {
      if (key !== undefined) {
        if (valid()) emit('gisPickCancel', key);
      } else if (pickAlive && props.picking) emit('cancelPick');
    },
    toggle: (event: Event) => {
      if (key !== undefined && valid())
        emit('gisPickToggle', { key, enabled: (event.target as HTMLInputElement).checked });
    },
  };
});
function pickAt(pixel: number[]) {
  if (!pickAlive || !map || !pickActive.value || !props.gisPick?.enabled) return;
  const clusters = pickNodes?.getSource()?.getFeatures() ?? [];
  pickClustered.value =
    props.showNodes && clusters.some((feature) => (feature.get('features')?.length ?? 0) > 1);
  const targets = renderedPickTargets(
    props.gisPick.targets,
    clusters,
    pickSources?.getSource()?.getFeatures() ?? [],
    props.showNodes && !!pickNodes?.getVisible(),
    props.showInterferences && !!pickSources?.getVisible(),
  );
  return nearestPickTarget(
    pixel,
    targets,
    props.gisPick.owner,
    (coordinate) => map!.getPixelFromCoordinate(projectCoordinate(coordinate)),
    map.getSize() ?? [],
  );
}
// OL 的 singleclick 延迟 250ms；把按下时的会话归属保存在同次 click 的原事件上。
type PickPress = { key?: string; epoch: number; picking: boolean };
let pickPress: PickPress | undefined;
const pickClicks = new WeakMap<object, PickPress>();
function startPick() {
  if (props.gisPick)
    pickPress = { key: props.gisPick.key, epoch: pickEpoch.value, picking: props.picking };
  if (props.planningCandidates)
    candidatePress = {
      owner: props.planningCandidates.owner,
      epoch: props.planningCandidates.epoch,
    };
}
watch(() => [props.gisPick, props.picking], clearPickHover, { deep: true, flush: 'sync' });
let observer: ResizeObserver | undefined;
let lastViewportKey = '';
let resizeFrame: number | undefined;
let lastSize = '';
const coverageAnalysis = computed(() => !!props.frozenCoverage && (props.frozenCoverageVisible ?? (!props.frozenNetwork || props.showCoverage)) && !fullScene.value);
const coverageVisible = computed(() => coverageAnalysis.value ||
  !!props.planningOverlay?.coverage && props.showCoverage ||
  !!props.mockCoverage && props.showCoverage ||
  props.deviceCoverages.length > 0 && (props.gisResultLayers?.coverage.visible ?? true));
const grayTerrain = ref(true);
const coverageAlpha = ref(1), analysisLinksVisible = ref(true), analysisLinksAlpha = ref(0.4);
const cursorPower = ref<number | null>(null);
let analysisLinks: VectorLayer[] = [];
function applyCoverageDisplay() {
  frozenCoverageRender?.layer.setOpacity(coverageAlpha.value);
  frozenCoverageRender?.difference?.setOpacity(coverageAlpha.value);
  for (const { layer } of comparisonLayers.values()) layer.setOpacity(coverageAlpha.value);
  for (const layer of analysisLinks) {
    const alpha = coverageVisible.value ? analysisLinksAlpha.value : (props.topologyOpacity ?? 1);
    layer.setOpacity(alpha);
    layer.setVisible((!coverageVisible.value || analysisLinksVisible.value) && props.showLinks && alpha > 0);
  }
}
function appendAnalysisNetwork(layers: import('ol/layer/Base').default[], network: VectorLayer, kind: string) {
  if (coverageVisible.value || (kind === 'frozen-plan-link' && props.topologyOpacity !== undefined)) {
    const source = network.getSource();
    const links = source?.getFeatures().filter(feature => feature.get('kind') === kind) ?? [];
    if (source && links.length) {
      source.removeFeatures(links);
      const linkLayer = new VectorLayer({ source: new VectorSource({ features: links }), zIndex: 39 });
      analysisLinks.push(linkLayer);
      layers.push(linkLayer);
    }
  }
  layers.push(network);
}
watch([coverageAlpha, analysisLinksVisible, analysisLinksAlpha, coverageVisible, () => props.showLinks], applyCoverageDisplay);
watch(() => props.frozenCoverage, () => { cursorPower.value = null; });
let renderedCoverage: ReturnType<typeof coverageLayers> | null = null;
let frozenCoverageRender:{value:FrozenCoverageOverlay;snapshot:string;planId?:string;layer:ReturnType<typeof frozenCoverageLayer>;deviceLayer:ReturnType<typeof frozenCoverageDeviceLayer>;difference:ReturnType<typeof interferenceDifferenceLayer>}|null=null;
const comparisonLayers = new globalThis.Map<string, { overlay: FrozenCoverageOverlay; layer: ReturnType<typeof frozenCoverageLayer> }>();
function updateComparisonCoverage() {
  const snapshot = props.frozenNetwork?.identity.snapshot_id;
  const wanted = snapshot && !fullScene.value && props.showCoverage ? props.comparisonCoverage ?? [] : [];
  for (const [id, current] of comparisonLayers) {
    if (wanted.some(row => row.deviceId === id && row.result === current.overlay.result
      && row.anchor.snapshot_id === current.overlay.anchor.snapshot_id && row.comparisonColor === current.overlay.comparisonColor)) continue;
    current.layer.getSource()?.dispose();
    current.layer.dispose();
    comparisonLayers.delete(id);
  }
  if (!snapshot) return [];
  return wanted.map(overlay => {
    const existing = comparisonLayers.get(overlay.deviceId);
    if (existing) return existing.layer;
    const layer = frozenCoverageLayer(overlay, snapshot, props.frozenNetwork?.identity.plan_id);
    layer.setOpacity(coverageAlpha.value);
    layer.setZIndex(27);
    comparisonLayers.set(overlay.deviceId, { overlay, layer });
    return layer;
  });
}
function clearComparisonCoverage() {
  for (const { layer } of comparisonLayers.values()) {
    layer.getSource()?.dispose();
    layer.dispose();
  }
  comparisonLayers.clear();
}
function clearFrozenCoverage(){for(const layer of frozenCoverageRender?[frozenCoverageRender.layer,frozenCoverageRender.deviceLayer,frozenCoverageRender.difference]:[]){layer?.getSource()?.dispose();layer?.dispose();}frozenCoverageRender=null;}
function updateFrozenCoverage(){
  const value=props.frozenCoverage,snapshot=props.frozenNetwork?.identity.snapshot_id??props.planningOverlay?.snapshotId,planId=props.frozenNetwork?.identity.plan_id;
  if(!value||!snapshot||fullScene.value){clearFrozenCoverage();return null;}
  if(!frozenCoverageRender||frozenCoverageRender.value!==value||frozenCoverageRender.snapshot!==snapshot||frozenCoverageRender.planId!==planId){
    clearFrozenCoverage();frozenCoverageRender={value,snapshot,planId,layer:frozenCoverageLayer(value,snapshot,planId),deviceLayer:frozenCoverageDeviceLayer(value,snapshot,planId,props.readonlySituation),difference:interferenceDifferenceLayer(value)};
  }
  return frozenCoverageRender.layer;
}
let coverageKey: { value: PlanningMapOverlay['coverage']; url: string } | null = null;
// 道路按视口加载离线瓦片，业务图层无需等待；卸载时取消当前地图未完成的道路请求。
const roadManager = roadLayer((state) => {
  roadState.value = state;
});
const roads = roadManager.layer;
let originalRoadExtent:number[]|undefined,settingRoadExtent=false;
function updateRoadClip(){
  const dem=props.terrainBasemap?.extent;
  let target=originalRoadExtent;
  if(dem&&target){
    const a=projectCoordinate([dem[0],dem[1]]),b=projectCoordinate([dem[2],dem[3]]);
    target=[Math.max(target[0],a[0]),Math.max(target[1],a[1]),Math.min(target[2],b[0]),Math.min(target[3],b[1])];
    if(target[0]>=target[2]||target[1]>=target[3])target=[0,0,0,0];
  }
  const current=roads.getExtent();
  if(current===target||current&&target&&current.every((part,i)=>part===target![i]))return;
  // 仅裁剪显示范围，保留道路瓦片自己的真实坐标与许可信息。
  settingRoadExtent=true;try{roads.setExtent(target);}finally{settingRoadExtent=false;}
}
const roadClipListener=roads.on('change:extent',()=>{if(!settingRoadExtent){originalRoadExtent=roads.getExtent()?.slice();updateRoadClip();}});
const terrainRenderError = ref(false);
let terrainLayer: ImageLayer<ImageStatic> | TileLayer<XYZ> | null = null;
let elevationSampler: ReturnType<typeof createElevationSampler> | undefined;
const cursorStatus = ref<{ coordinate: Coordinate; metres: number | null } | null>(null);
let cursorPosition: Coordinate | undefined;
let cursorFrame: number | undefined;
let cursorRequest: AbortController | undefined;

function clearCursorStatus() {
  if (cursorFrame !== undefined) cancelAnimationFrame(cursorFrame);
  cursorFrame = undefined;
  cursorRequest?.abort();
  cursorRequest = undefined;
  cursorPosition = undefined;
  cursorStatus.value = null;
}

function scheduleCursorSample() {
  // Coalesce fast movement and keep at most one raster read in flight.
  if (cursorFrame !== undefined || cursorRequest) return;
  cursorFrame = requestAnimationFrame(() => {
    cursorFrame = undefined;
    const coordinate = cursorPosition;
    if (coordinate) void sampleCursor(coordinate);
  });
}

async function sampleCursor(coordinate: Coordinate) {
  const sampler = elevationSampler;
  if (!sampler) {
    cursorStatus.value = { coordinate, metres: null };
    return;
  }
  const request = new AbortController();
  cursorRequest = request;
  if (!cursorStatus.value) cursorStatus.value = { coordinate, metres: null };
  let metres: number | null = null;
  try {
    metres = await sampler(coordinate[0], coordinate[1], request.signal);
  } catch {
    // Coordinates remain usable where the sample tile cannot be read.
  } finally {
    if (cursorRequest === request) {
      cursorRequest = undefined;
      cursorStatus.value = { coordinate, metres };
      if (cursorPosition !== coordinate) scheduleCursorSample();
    }
  }
}

let terrainKey: TerrainBasemap | null = null;
let terrainListeners: EventsKey[] = [];
let terrainFallbackRequest: AbortController | undefined;
let terrainFallback: TerrainBasemap | undefined;
async function recoverTerrain(key: TerrainBasemap, failedLayer: TileLayer<XYZ>) {
  if (!key.loadFallback || terrainFallbackRequest || terrainFallback) return;
  const controller = new AbortController();
  terrainFallbackRequest = controller;
  try {
    const fallback = await key.loadFallback(controller.signal);
    if (controller.signal.aborted || terrainKey !== key || terrainLayer !== failedLayer) {
      fallback.dispose();
      return;
    }
    terrainFallback = fallback;
    unByKey(terrainListeners);
    const image = new ImageStatic({ url: fallback.url, imageExtent: fallback.extent, projection: 'EPSG:4326' });
    terrainLayer = new ImageLayer({ source: image, className: 'ol-layer coverage-terrain-layer' });
    terrainListeners = [image.on('imageloaderror', () => { terrainRenderError.value = true; })];
    terrainRenderError.value = false;
    failedLayer.getSource()?.dispose();
    failedLayer.dispose();
    paint();
  } catch {
    if (!controller.signal.aborted) terrainRenderError.value = true;
  }
}

function clearTerrain() {
  clearCursorStatus();


  elevationSampler = undefined;
  terrainFallbackRequest?.abort();
  terrainFallbackRequest = undefined;
  terrainFallback?.dispose();
  terrainFallback = undefined;
  unByKey(terrainListeners);
  terrainListeners = [];
  terrainLayer?.getSource()?.dispose();
  terrainLayer?.dispose();
  terrainLayer = null;
  terrainKey = null;
  terrainRenderError.value = false;
}
function updateTerrain() {
  if (terrainKey === (props.terrainBasemap ?? null)) return;
  clearTerrain();
  clearFrozenCoverage();
  if (!props.terrainBasemap) return;
  terrainKey = props.terrainBasemap;
  if (terrainKey.pyramid) {
    const { pyramid, extent } = terrainKey;
    const coverage = transformExtent(extent, 'EPSG:4326', 'EPSG:3857');
    const tileGrid = createXYZ({ minZoom: pyramid.minZoom, maxZoom: pyramid.maxZoom });
    const source = new XYZ({ tileGrid, wrapX: false, tileUrlFunction: (tile) =>
      tile && intersects(coverage, tileGrid.getTileCoordExtent(tile))
        ? `${pyramid.url}/xyz/${tile.join('/')}.webp` : undefined,
    });
    const layer = new TileLayer({ source, extent: coverage, className: 'ol-layer coverage-terrain-layer' });
    terrainLayer = layer;
    const failed = new Set<string>();
    terrainListeners = [
      source.on('tileloaderror', ({ tile }) => {
        failed.add(tile.getKey());
        terrainRenderError.value = true;
        if (terrainKey && terrainLayer === layer) void recoverTerrain(terrainKey, layer);
      }),
      source.on('tileloadend', ({ tile }) => {
        failed.delete(tile.getKey());
        terrainRenderError.value = failed.size > 0;
      }),
    ];
    elevationSampler = createElevationSampler(pyramid, extent);

    return;
  }
  const source = new ImageStatic({ url: terrainKey.url, imageExtent: terrainKey.extent, projection: 'EPSG:4326' });
  const layer = new ImageLayer({ source, className: 'ol-layer coverage-terrain-layer' });
  terrainLayer = layer;
  // 换版后移除监听；迟到的旧图事件不得影响新图层。
  terrainListeners = [source.on('imageloaderror', () => {
    if (terrainLayer !== layer) return;
    terrainRenderError.value = true;
    layer.setVisible(false);
  }), source.on('imageloadend', () => {
    if (terrainLayer !== layer) return;
    terrainRenderError.value = false;
    layer.setVisible(true);
  })];
}
let renderedRegions: ReturnType<typeof regionLayer>[] = [];
let renderedDiagnosis: (ReturnType<typeof diagnosisRegionLayer> | ReturnType<typeof diagnosisPropagationLayer>)[] = [];
let renderedAnalysisRegion: ReturnType<typeof interferenceImpactLayers>['regions'] | undefined;
let renderedWorkbench: ReturnType<typeof interferenceWorkbenchDisplayLayers> | undefined;

function applyLayerVisibility() {
  renderedRegions.forEach((layer, index) => {
    const setting = gisLayers.value?.[index === 0 ? 'coverage' : 'illustration'] ?? coverageSetting.value;
    layer.setOpacity(setting.opacity);
    layer.setVisible(setting.visible);
  });
  renderedDiagnosis.forEach(layer => {
    layer.setOpacity(diagnosisSetting.value.opacity);
    layer.setVisible(diagnosisShown.value);
  });
  renderedAnalysisRegion?.setOpacity(gisLayers.value?.interference.opacity ?? props.opacity);
  renderedAnalysisRegion?.setVisible(gisLayers.value?.interference.visible ?? props.showCoverage);
  if (renderedWorkbench) {
    const alpha = props.topologyOpacity ?? 1;
    renderedWorkbench.areas.setOpacity(props.opacity);
    renderedWorkbench.areas.setVisible(props.showCoverage && props.opacity > 0);
    renderedWorkbench.links.setOpacity(alpha);
    renderedWorkbench.links.setVisible(props.showLinks && alpha > 0);
  }
}

function refreshLayerVisibility() {
  applyLayerVisibility();
  if (fullScene.value) {
    updateMockCoverage();
    updateDeviceCoverage();
  } else updateHttpCoverage();
}

function paint() {
  if (!map) return;
  renderedRegions = [];
  renderedDiagnosis = [];
  renderedAnalysisRegion = undefined;
  if (renderedWorkbench) {
    for (const layer of [renderedWorkbench.areas, renderedWorkbench.links, renderedWorkbench.objects]) {
      layer.getSource()?.dispose();
      layer.dispose();
    }
  }
  renderedWorkbench = undefined;
  updateTerrain();
  for (const layer of analysisLinks) { layer.getSource()?.dispose(); layer.dispose(); }
  analysisLinks = [];
  const frozenLayer=updateFrozenCoverage();
  updateRoadClip();
  if(!props.readonlySituation)clearHoverPreview();
  clearPickHover();
  pickClustered.value = false;
  if (pickClusterListener) unByKey(pickClusterListener);
  pickClusterListener = undefined;
  pickNodes = undefined;
  pickSources = undefined;
  // 清空结果后失效旧图片回调；仅切换页签时仍复用该快照的图层。
  if (fullScene.value || !props.planningOverlay?.coverage) {
    renderedCoverage = null;
    coverageKey = null;
    rasterRenderState.value = 'idle';
  }
  devicePoints.update(devicePointFrame.value);
  planningCandidatePoints.update(props.planningCandidates);
  updateDeployment();
  if (!fullScene.value) {
    // 简单资源底层不创建其他网络图层；富场景继续组合已提供的结果。
    renderedLinks = null;
    renderedCandidates = null;
    renderedImpactLinks = undefined;
    impactObjectCounts.value = { nodes: 0, links: 0 };
    updateLinkDisplay();
    roads.setVisible(props.showRoads);
    const layers: import('ol/layer/Base').default[] = [...(terrainLayer ? [terrainLayer] : []), roads];
    layers.push(...updateComparisonCoverage());
    if (frozenLayer && frozenCoverageRender && coverageAnalysis.value) {
      layers.push(frozenLayer, frozenCoverageRender.deviceLayer);
      if (frozenCoverageRender.difference) layers.push(frozenCoverageRender.difference);
    }
    if (!frozenLayer && props.planningOverlay?.coverage && props.showCoverage) {
      const url = coverageImage.url.value;
      if (
        !coverageKey ||
        coverageKey.value !== props.planningOverlay.coverage ||
        coverageKey.url !== url
      ) {
        renderedCoverage = coverageLayers(
          props.planningOverlay.coverage,
          url,
          map.getView().getZoom() ?? 9,
          props.opacity,
        );
        coverageKey = { value: props.planningOverlay.coverage, url };
        rasterRenderState.value = 'idle';
        const current = renderedCoverage;
        // 旧快照事件不影响新结果；只更新样式与显隐，不重新创建图片源。
        current.raster?.getSource()?.on('imageloadstart', () => {
          if (renderedCoverage === current) {
            rasterRenderState.value = 'loading';
            updateHttpCoverage();
          }
        });
        current.raster?.getSource()?.on('imageloadend', () => {
          if (renderedCoverage === current) {
            rasterRenderState.value = 'ready';
            updateHttpCoverage();
          }
        });
        current.raster?.getSource()?.on('imageloaderror', () => {
          if (renderedCoverage === current) {
            rasterRenderState.value = 'error';
            updateHttpCoverage();
          }
        });
      }
      const coverage = renderedCoverage!;
      updateHttpCoverage();
      if (coverage.raster) layers.push(coverage.raster);
      layers.push(coverage.vector);
    }
    interferenceGeometryNotice.value = '';
    if (props.interferenceProjection) {
      renderedWorkbench = interferenceWorkbenchDisplayLayers(props.interferenceProjection, props.selectedId, props.selectedLinkId, props.selectedInterferenceId);
      interferenceGeometryNotice.value = renderedWorkbench.notice;
      layers.push(renderedWorkbench.areas, renderedWorkbench.links, renderedWorkbench.objects);
    }
    else if (props.frozenNetwork) {
      appendAnalysisNetwork(layers, gisPlanLayer(props.frozenNetwork, { node: props.selectedId, link: props.selectedLinkId, demand: props.selectedDemandId }, { linksVisible: props.showLinks, topologyOpacity: undefined, readonlySituation: props.readonlySituation }), 'frozen-plan-link');
      statusDevices.update(props.frozenNetwork, props.frozenDeviceStatus);
      if (statusDevices.key()) layers.push(statusDevices.layer);
    }
    else layers.push(resourceReadLayer(props.resourceFrame, props.selectedId, props.resourceSelectedKind));
    if(props.frozenNetwork&&props.showInterferences&&props.interferences.length)layers.push(interferenceLayer(props.interferences,props.selectedInterferenceId,props.readonlySituation));
    if (props.planningOverlay)
      appendAnalysisNetwork(layers,
        planningApiLayer(props.planningOverlay, props.selectedId, props.selectedLinkId, [
          ...props.highlightStationIds,
          ...props.highlightLinkIds,
        ], props.showLinks), 'api-planned-link',
      );
    if (props.planningCandidates) layers.push(planningCandidatePoints.layer);
    if (props.deploymentConstraints) layers.push(deploymentLayer.layer);
    if (linkPopup.value) layers.push(linkOutline);
    applyLayerVisibility();
    applyCoverageDisplay();
    map.setLayers(layers);
    refreshRadioWavePoints();
    return;
  }
  // 按快照复用图片层；切换页签、缩放、节点选择不重新加载图片。
  if (mockCoverageKey !== props.mockCoverage) {
    mockCoverageLayers?.dispose();
    mockCoverageKey = props.mockCoverage;
    mockCoverageState.value = 'idle';
    mockCoverageLayers = props.mockCoverage
      ? createMockCoverageLayers(props.mockCoverage, (state) => {
          mockCoverageState.value = state;
        })
      : null;
  }
  updateMockCoverage();
  const deviceCoverageLayers = updateDeviceCoverage();
  const regionRows = props.deviceCoverageActive
    ? props.regions.filter((region) => region.kind === 'impact')
    : props.mockCoverage
      ? props.regions.filter((region) => region.kind !== 'coverage')
      : props.regions;
  const regionLayers: ReturnType<typeof regionLayer>[] = [];
  if (gisLayers.value) {
    // 原有影响示意只按 kind 分组，不推测其属于故障还是干扰。
    const groups = splitGisRegions(regionRows);
    for (const id of ['coverage', 'illustration'] as const) {
      regionLayers.push(regionLayer(groups[id]));
    }
  } else {
    regionLayers.push(regionLayer(regionRows));
  }
  renderedRegions = regionLayers;
  const links = linkLayer(props.links, props.stations, false, props.highlightLinkIds, linkDisplay);
  renderedLinks = links;
  // 候选只读取当前维护集合，缺失或空集合都不补入旧结果。
  const candidates = candidateLinkLayer(
    props.candidateWorkset ?? [],
    props.candidateStations ?? props.stations,
    props.selectedCandidateLinkId,
  );
  renderedCandidates = candidates;
  candidates.setVisible(props.showCandidates);
  const nodes = nodeLayer(
    props.stations,
    props.selectedId,
    props.highlightStationIds,
    props.resourceMarkers,
  );
  nodes.setVisible(props.showNodes);
  roads.setVisible(props.showRoads);
  // 诊断叠加层独立于资源真实状态；默认空输入不改变原页面。
  const impacts = diagnosisRegionLayer(props.diagnosisRegions);
  const propagation = diagnosisPropagationLayer(
    props.diagnosisPaths,
    props.stations,
    props.diagnosisDevices,
    props.links,
  );
  renderedDiagnosis = [impacts, propagation];
  const interference = interferenceLayer(props.interferences, props.selectedInterferenceId);
  interference.setVisible(props.showInterferences);
  if (props.gisPick) {
    pickNodes = nodes;
    pickSources = interference;
    pickClusterListener = nodes.getSource()!.on('change', () => {
      clearPickHover();
      pickClustered.value =
        props.showNodes &&
        nodes
          .getSource()!
          .getFeatures()
          .some((feature) => (feature.get('features')?.length ?? 0) > 1);
    });
  }
  const demands = demandLayer(props.demands, props.stations, props.selectedDemandId);
  demands.setVisible(props.showDemands);
  const analysis = interferenceImpactLayers(
    props.interferenceImpact,
    props.stations,
    props.links,
    props.selectedLinkId || props.selectedId,
    topologyEnabled.value,
  );
  renderedImpactLinks = analysis.linkObjects;
  impactObjectCounts.value = {
    nodes: analysis.objects
      .getSource()!
      .getFeatures()
      .filter((feature) => feature.get('kind') === 'interference-node').length,
    links: analysis.linkObjects?.getSource()?.getFeatures().length ?? 0,
  };
  renderedAnalysisRegion = analysis.regions;
  applyLayerVisibility();
  // 公共点位沿用服务聚合，仅用同版本完整资料补充已有的人工来源样式。
  const resourceBase = props.resourceRead
    ? resourceReadLayer(props.resourceFrame, props.selectedId, props.resourceSelectedKind)
    : null;
  if (resourceBase && props.resourceMarkers) {
    const style = resourceBase.getStyleFunction()!,
      manual = new Set(
        props.stations.filter((node) => node.origin === 'MANUAL').map((node) => node.id),
      );
    resourceBase.setStyle((feature, resolution) => {
      const current = style(feature, resolution),
        point = feature.get('object');
      if (!point || point.kind !== 'node' || !manual.has(point.id) || point.id === props.selectedId)
        return current;
      const copy = (
        Array.isArray(current) ? current : current instanceof Style ? [current] : []
      ).map((item) => item.clone());
      for (const item of copy) {
        const image = item.getImage();
        if (image instanceof CircleStyle) {
          image.getStroke()?.setColor('#dcb976');
          image.getStroke()?.setWidth(3);
        }
      }
      copy.push(new Style({image:new CircleStyle({radius:17,stroke:new Stroke({color:'#dcb976',width:2})})}));
      return copy;
    });
  }
  map.setLayers([
    ...(linkPopup.value ? [linkOutline] : []),
    ...(terrainLayer ? [terrainLayer] : []),
    roads,
    ...deviceCoverageLayers,
    ...(mockCoverageLayers
      ? [
          ...(mockCoverageLayers.raster ? [mockCoverageLayers.raster] : []),
          mockCoverageLayers.vector,
        ]
      : []),
    ...regionLayers,
    impacts,
    analysis.regions,
    candidates,
    links,
    demands,
    ...(resourceBase ? [resourceBase] : [nodes]),
    ...(devicePointFrame.value ? [devicePoints.layer] : []),
    ...(props.planningCandidates ? [planningCandidatePoints.layer] : []),
    ...(props.deploymentConstraints ? [deploymentLayer.layer] : []),
    ...(analysis.linkObjects ? [analysis.linkObjects] : []),
    analysis.objects,
    ...(!props.resourceRead ? [interference] : []),
    resourcePickLayer(props.pickPreview),
    ...(props.gisPick ? [pickHighlight.layer] : []),
    diagnosisFaultLayer(props.diagnosisFaults, props.stations, props.diagnosisDevices, props.links),
    propagation,
  ]);
  updateLinkDisplay();
  refreshRadioWavePoints();
}
function updateLinkDisplay() {
  linkDisplay.zoom = map?.getView().getZoom() ?? 9;
  linkDisplay.selectedLinkId = props.selectedLinkId;
  linkDisplay.diagnosisStates = props.diagnosisLinkStates;
  // 从已生成要素检查，资源筛选或缺失端点不会因“保留故障”而被重新加入。
  const drawable =
    renderedLinks
      ?.getSource()
      ?.getFeatures()
      .map((feature) => feature.get('link') as NetworkLink) ?? [];
  const visible = fullScene.value && topologyShown.value;
  // 只更新当前两类链路层，不重建图片、其他图层或改变视角。
  const opacity = topologyEnabled.value ? props.topologyOpacity! : 1;
  renderedLinks?.setOpacity(opacity);
  renderedLinks?.setVisible(visible);
  renderedImpactLinks?.setOpacity(opacity);
  renderedImpactLinks?.setVisible(visible);
  topologySimplified.value =
    visible &&
    drawable.some(
      (link) =>
        !shouldDisplayLink(
          link,
          linkDisplay.zoom,
          props.highlightLinkIds.includes(link.id) || props.selectedLinkId === link.id,
        ),
    );
  faultPulse?.setActive(visible && drawable.some((link) => link.state === 'FAULT'));
  renderedLinks?.changed();
}
function updateMockCoverage() {
  mockCoverageLayers?.setDisplay(
    props.mockCoverageDisplay,
    map?.getView().getZoom() ?? 9,
    coverageSetting.value.visible,
    coverageSetting.value.opacity,
  );
}
function updateHttpCoverage() {
  renderedCoverage?.setDisplay(
    props.coverageDisplay,
    map?.getView().getZoom() ?? 9,
    rasterRenderState.value,
    !fullScene.value && props.showCoverage,
    props.opacity,
  );
}
function retryMockCoverage() {
  mockCoverageLayers?.retry();
}
function updateDeviceCoverage() {
  return deviceLayers.update(
    props.deviceCoverages,
    props.deviceCoverageDisplay,
    map?.getView().getZoom() ?? 9,
    props.deviceCoverageActive && coverageSetting.value.visible,
    coverageSetting.value.opacity,
  );
}
function retryDeviceCoverage(snapshotId: string) {
  deviceLayers.retry(snapshotId);
}
function fitDeviceCoverage(snapshotId: string) {
  const row = props.deviceCoverages.find((item) => item.sample.snapshotId === snapshotId);
  const bbox =
    row?.representation === 'heatmap'
      ? row.sample.heatmapPng?.bbox
      : row?.sample.coverage.rasterPng?.bbox;
  if (
    !map ||
    !props.deviceCoverageActive ||
    !coverageSetting.value.visible ||
    !row?.visible ||
    !bbox
  )
    return;
  map
    .getView()
    .fit(
      boundingExtent([
        projectCoordinate([bbox[0], bbox[1]]),
        projectCoordinate([bbox[2], bbox[3]]),
      ]),
      { padding: [65, 65, 80, 65], maxZoom: 13, duration: 250 },
    );
}
function fit() {
  if (map && props.readonlySituation) {
    const size = map.getSize();
    if (!size || size.some(length => length <= 0)) return;
    const [width, height] = size;
    const side = Math.min(52, width / 8);
    map.getView().fit(situationAreaExtent(), {
      size,
      padding: [Math.min(32, height / 8), side, Math.min(54, height / 6), side],
    });
    return;
  }
  if(map&&props.frozenCoverage){
    const layer=updateFrozenCoverage(),source=layer?.getSource(),extent=source?.getExtent();
    if(source?.getFeatures().length&&extent&&extent.every(Number.isFinite)){
      map.getView().fit(extent,{padding:[65,65,60,65],maxZoom:13,duration:250});
      return;
    }
  }
  if (map && props.interferenceProjection) {
    const points = workbenchCoordinates(props.interferenceProjection);
    if (points.length) map.getView().fit(boundingExtent(points.map(projectCoordinate)), { padding: [65, 65, 60, 65], maxZoom: 11 });
    return;
  }
  if (map && props.frozenNetwork?.nodes.length) {
    map.getView().fit(boundingExtent(props.frozenNetwork.nodes.map(node => projectCoordinate(node.coordinate))), { padding: [65, 65, 60, 65], maxZoom: 11 });
    return;
  }
  if (map && props.resourceRead && props.resourceBounds) {
    const b = props.resourceBounds;
    map
      .getView()
      .fit(boundingExtent([projectCoordinate([b[0], b[1]]), projectCoordinate([b[2], b[3]])]), {
        padding: [65, 65, 60, 65],
        maxZoom: 11,
      });
    return;
  }
  if (!map || !props.stations.length) return;
  map
    .getView()
    .fit(boundingExtent(props.stations.map((station) => projectCoordinate(station.coordinate))), {
      padding: [65, 65, 60, 65],
      maxZoom: 11,
    });
}
function locate() {
  const candidate =
    fullScene.value &&
    props.candidateWorkset?.find((item) => item.id === props.selectedCandidateLinkId);
  if (candidate) {
    locateCandidate(candidate);
    return;
  }
  const link = props.links.find((item) => item.id === props.selectedLinkId);
  if (map && link) {
    const endpoints = props.stations.filter((item) => item.id === link.a || item.id === link.b);
    if (endpoints.length === 2)
      map
        .getView()
        .fit(boundingExtent(endpoints.map((item) => projectCoordinate(item.coordinate))), {
          padding: [90, 90, 90, 90],
          maxZoom: 12,
          duration: 300,
        });
    return;
  }
  const source = props.interferences.find((row) => row.id === props.selectedInterferenceId);
  if (map && source) {
    map
      .getView()
      .animate({ center: projectCoordinate(source.coordinate), zoom: 12, duration: 300 });
    return;
  }
  const station = props.stations.find((item) => item.id === props.selectedId);
  if (map && station)
    map
      .getView()
      .animate({ center: projectCoordinate(station.coordinate), zoom: 12, duration: 300 });
}
function locateCandidate(link: CandidateLink) {
  if (!map || !fullScene.value || props.candidateWorkset === undefined) return;
  // 定位仅使用合法端点；即使候选层隐藏也保持用户的显隐偏好。
  const points = candidateEndpoints(link, props.candidateStations ?? props.stations);
  if (points.length === 2)
    map.getView().fit(boundingExtent(points.map(projectCoordinate)), {
      padding: [90, 90, 90, 90],
      maxZoom: 12,
      duration: 300,
    });
}
function locateResource(point: Coordinate) {
  map?.getView().animate({ center: projectCoordinate(point), zoom: 14, duration: 250 });
}
function expandResource(cluster: ResourceMapCluster) {
  if (cluster.expansionZoom === null) return;
  map?.getView().animate({
    center: projectCoordinate(cluster.coordinate),
    zoom: cluster.expansionZoom,
    duration: 250,
  });
}
onMounted(() => {
  map = new Map({
    target: host.value,
    view: new View({
      center: projectCoordinate([114.65, 37.5]),
      zoom: 9,
      minZoom: props.resourceRead ? 0 : 6,
      maxZoom: 17,
    }),
    controls: defaults({
      rotate: !props.readonlySituation, attribution: !props.readonlySituation,
      zoomOptions: { zoomInTipLabel: '放大地图', zoomOutTipLabel: '缩小地图' },
      attributionOptions: { collapsible: false },
    }).extend(props.readonlySituation ? [] : [new ScaleLine()]),
  });

  releaseDragGuard = guardMapDrag(map.getViewport(), () => map?.getView().cancelAnimations());
  syncRadioWaves();
  releaseStatusRender = observeGisDeviceStatusRender(map, statusDevices, () => props.interferenceProjection ? null : props.frozenDeviceStatus,
    value => emit('deviceStatusRendered', value));
  // 闪烁只使当前链路层重绘；不调用 paint、重建覆盖图或请求业务数据。
  faultPulse = createFaultPulse((dimmed) => {
    linkDisplay.faultDimmed = dimmed;
    renderedLinks?.changed();
  });
  map.on('moveend', () => {
    if (!props.resourceRead) return;
    const bbox = resourceViewport(map!.getView().calculateExtent(map!.getSize()));
    if (bbox) {
      const zoom=Math.round((map!.getView().getZoom() ?? 9) * 100) / 100;
      const key=JSON.stringify([bbox.map(part=>Math.round(part*1e7)/1e7),zoom]);
      if(key!==lastViewportKey){lastViewportKey=key;emit('viewport',bbox,zoom);}
    }
  });
  // 缩放只调整已创建图层的可见性，不重建几何或重复加载图片。
  map.getView().on('change:resolution', () => {

    updateLinkDisplay();
    updateMockCoverage();
    updateDeviceCoverage();
    updateHttpCoverage();
  });
  paint();
  if (!props.readonlySituation) fit();
  map.on('pointermove', (event) => {
    if (event.dragging || (event.originalEvent && 'buttons' in event.originalEvent && (event.originalEvent.buttons & 1) !== 0)) return;
    cursorPosition = unprojectCoordinate(event.coordinate);
    scheduleCursorSample();
    if (coverageAnalysis.value && props.frozenCoverage?.display !== 'boundary') {
      const samples = frozenCoverageRender?.layer.getSource()?.getFeaturesAtCoordinate(event.coordinate) ?? [];
      const values = samples.map(feature => feature.get('rx_power_dbm')).filter(Number.isFinite);
      cursorPower.value = values.length ? Math.max(...values) : null;
    } else cursorPower.value = null;
    moveHoverPreview(event.pixel, event.dragging);
  });
  map.on('movestart', clearHoverPreview);
  map.on('pointerdrag', clearHoverPreview);
  hoverViewListeners.push(
    map.getView().on('change:center', clearHoverPreview),
    map.getView().on('change:resolution', clearHoverPreview),
    map.getView().on('change:rotation', clearHoverPreview),
  );
  if (props.gisPick) {
    pickViewListeners.push(
      map.getView().on('change:center', clearPickHover),
      map.getView().on('change:resolution', clearPickHover),
      map.getView().on('change:rotation', clearPickHover),
    );
    map.on('movestart', clearPickHover);
    map.on('pointerdrag', clearPickHover);
    map.on('pointermove', (event) => {
      if (!pickAlive || event.dragging || (event.originalEvent && 'buttons' in event.originalEvent && (event.originalEvent.buttons & 1) !== 0) || !pickActive.value) {
        clearPickHover();
        return;
      }
      pickHover.value = pickAt(event.pixel);
      pickHighlight.update(pickHover.value);
    });
  }
  // singleclick 延迟期间可能换方案；按原始点击携带的代次核对。
  map.getViewport().addEventListener('pointerdown', captureReadPress, true);
  map.on('click', (event) => {
    if (event.originalEvent && readPress) readClicks.set(event.originalEvent, readPress);
    readPress = '';
    if (props.readonlySituation) return;
    clearHoverPreview();
    if (props.gisPick) {
      if (event.originalEvent)
        pickClicks.set(event.originalEvent, pickPress ?? { epoch: -1, picking: props.picking });
      pickPress = undefined;
    }
    if (event.originalEvent && candidatePress)
      candidateClicks.set(event.originalEvent, candidatePress);
    candidatePress = undefined;
  });
  map.on('postrender', positionLinkPopup);
  map.on('singleclick', (event) => {
    clearLinkPopup();
    if (props.readonlySituation) {
      if (event.originalEvent && readClicks.get(event.originalEvent) === readOwner()) {
        const node = map?.forEachFeatureAtPixel(event.pixel, feature =>
          feature.get('kind') === 'frozen-plan-node'
            && feature.get('snapshot') === props.frozenNetwork?.identity.snapshot_id
            ? feature.get('objectId') as string : undefined, { hitTolerance: 6 });
        if (node) {
          emit('selectFrozenNode', node);
          return;
        }
        map?.forEachFeatureAtPixel(event.pixel, (feature) => {
          if (feature.get('kind') === 'frozen-plan-link' && feature.get('snapshot') === props.frozenNetwork?.identity.snapshot_id)
            return showLinkPopup(feature as Feature, event.coordinate) || undefined;
        }, { hitTolerance: 4 });
      }
      return;
    }
    const press = event.originalEvent && pickClicks.get(event.originalEvent);
    if (props.gisPick && (props.picking || press?.picking)) {
      if (
        pickAlive &&
        press?.picking &&
        pickActive.value &&
        press.key === props.gisPick.key &&
        press.epoch === pickEpoch.value
      ) {
        const target = pickAt(event.pixel),
          coordinate = target
            ? ([...target.coordinate] as Coordinate)
            : unprojectCoordinate(event.coordinate);
        if (validPickCoordinate(coordinate))
          emit('gisPick', { key: press.key, coordinate, ...(target ? { target } : {}) });
      }
      return;
    }
    if (props.picking) {
      emit('pick', unprojectCoordinate(event.coordinate));
      return;
    }
    map?.forEachFeatureAtPixel(event.pixel, (feature) => {
      const statusTarget = statusDevices.pick(feature as Feature);
      if (statusTarget) {
        if (statusTarget.ids.length === 1 && event.originalEvent && readClicks.get(event.originalEvent) === readOwner()) {
          emit('selectFrozenDevice', statusTarget.ids[0]);
          return true;
        }
        return undefined;
      }
      const frozenKind = feature.get('kind');
      if (typeof frozenKind === 'string' && frozenKind.startsWith('workbench-')) {
        if (!event.originalEvent || readClicks.get(event.originalEvent) !== readOwner() || feature.get('owner') !== readOwner()) return true;
        const id = feature.get('objectId');
        if (frozenKind === 'workbench-node') emit('selectFrozenNode', id);
        if (frozenKind === 'workbench-link') {
          showLinkPopup(feature as Feature, event.coordinate);
          emit('selectFrozenLink', id);
        }
        if (frozenKind === 'workbench-source') emit('selectInterference', id);
        return frozenKind === 'workbench-area' ? undefined : true;
      }
      if (typeof frozenKind === 'string' && frozenKind.startsWith('frozen-plan-')) {
        if (!event.originalEvent || readClicks.get(event.originalEvent) !== readOwner()) return true;
        if (feature.get('snapshot') !== props.frozenNetwork?.identity.snapshot_id) return true;
        const id = feature.get('objectId');
        if (frozenKind === 'frozen-plan-node') emit('selectFrozenNode', id);
        if (frozenKind === 'frozen-plan-link') {
          showLinkPopup(feature as Feature, event.coordinate);
          emit('selectFrozenLink', id);
        }
        if (frozenKind === 'frozen-plan-demand') emit('selectFrozenDemand', id);
        return true;
      }
      // 输入区域不遮挡原资源选择，也不发出候选或正式部署事件。
      if (feature.get('kind') === 'deployment-constraint') return undefined;
      if (feature.get('kind') === 'planning-candidate-point') {
        const token = event.originalEvent && candidateClicks.get(event.originalEvent);
        const target = pickAlive ? planningCandidatePoints.pick(feature as Feature) : undefined;
        if (target && token?.owner === target.owner && token.epoch === target.epoch)
          emit('selectPlanningCandidate', target);
        return true;
      }
      if (feature.get('kind') === 'candidate-workset-link') {
        // 已移除、隐藏或切出资源模式的旧要素不能继续发出候选选择。
        if (
          !fullScene.value ||
          !props.showCandidates ||
          !renderedCandidates
            ?.getSource()
            ?.hasFeature(feature as Feature<import('ol/geom/LineString').default>)
        )
          return undefined;
        showLinkPopup(feature as Feature, event.coordinate);
        emit('selectCandidateLink', feature.get('objectId'));
        return true;
      }
      if (feature.get('kind') === 'gis-device-cluster') {
        if (!devicePointFrame.value) return true;
        const target = devicePoints.pick(feature as Feature);
        if (target?.version !== devicePointFrame.value.version) return true;
        if (target?.ids.length === 1) emit('selectDevice', target.ids[0], target.version);
        else if (target) emit('selectDeviceCluster', target.ids, target.version);
        return true;
      }
      if (feature.get('kind') === 'api-planning-node') {
        emit('select', feature.get('objectId'));
        return true;
      }
      if (feature.get('kind') === 'api-planned-link') {
        if (!props.showLinks) return undefined;
        showLinkPopup(feature as Feature, event.coordinate);
        emit('selectLink', feature.get('objectId'));
        return true;
      }
      if (feature.get('kind') === 'resource-read-point') {
        emit('selectResource', feature.get('object'));
        return true;
      }
      if (feature.get('kind') === 'resource-read-cluster') {
        emit('selectCluster', feature.get('cluster'));
        return true;
      }
      if (feature.get('kind') === 'interference-node') {
        emit('select', feature.get('objectId'));
        return true;
      }
      if (feature.get('kind') === 'interference-link') {
        if (topologyEnabled.value && !topologyShown.value) return undefined;
        showLinkPopup(feature as Feature, event.coordinate);
        emit('selectLink', feature.get('objectId'));
        return true;
      }
      if (feature.get('kind') === 'task-demand') {
        emit('selectDemand', feature.get('objectId'));
        return true;
      }
      if (feature.get('kind') === 'interference-source') {
        emit('selectInterference', feature.get('objectId'));
        return true;
      }
      if (feature.get('kind') === 'diagnosis-fault') {
        emit('selectFault', feature.get('objectType'), feature.get('objectId'));
        return true;
      }
      if (feature.get('kind') === 'planned-link') {
        if (topologyEnabled.value && !topologyShown.value) return undefined;
        const opened = showLinkPopup(feature as Feature, event.coordinate);
        if (!props.selectLinks) return opened || undefined;
        emit('selectLink', feature.get('objectId'));
        return true;
      }
      const members = feature.get('features') as Feature[] | undefined;
      if (!members) return undefined;
      if (members.length === 1) emit('select', (members[0].get('station') as Station).id);
      else
        map
          ?.getView()
          .fit(
            boundingExtent(
              members.map((item) => projectCoordinate((item.get('station') as Station).coordinate)),
            ),
            { padding: [70, 70, 70, 70], maxZoom: 14, duration: 250 },
          );
      return true;
    }, { hitTolerance: 4 });
  });
  observer = new ResizeObserver(() => {
    const element = host.value;
    if (!element || element.clientWidth <= 0 || element.clientHeight <= 0) return;
    const size = `${element.clientWidth}:${element.clientHeight}`;
    if (size === lastSize) return;
    const firstSize = !lastSize;
    lastSize = size;
    // 过滤同尺寸通知并合并一帧内多次变更，不在尺寸观察回调中同步改变布局。
    if (resizeFrame !== undefined) return;
    resizeFrame = requestAnimationFrame(() => {
      resizeFrame = undefined;
      if (!hoverAlive) return;
      clearHoverPreview();
      map?.updateSize();
      if (firstSize && props.readonlySituation) fit();
    });
  });
  observer.observe(host.value!);
});
watch(
  () => [
    props.resourceRead,
    props.terrainBasemap,
    props.richScene,
    props.resourceFrame,
    props.resourceSelectedKind,
    props.planningOverlay,
    props.frozenNetwork,
    props.interferenceProjection,
    coverageImage.url.value,
    props.mockCoverage,
    props.deviceCoverageActive,
    props.stations,
    props.interferenceImpact,
    props.interferences,
    props.showInterferences,
    props.selectedInterferenceId,
    props.pickPreview,
    props.resourceMarkers,
    props.links,
    props.regions,
    props.candidateWorkset,
    props.candidateStations,
    props.selectedCandidateLinkId,
    props.selectedId,
    props.selectedLinkId,
    props.diagnosisFaults,
    props.diagnosisLinkStates,
    props.diagnosisRegions,
    props.diagnosisPaths,
    props.diagnosisDevices,
    props.demands,
    props.selectedDemandId,
    props.showDemands,
    props.highlightStationIds,
    props.highlightLinkIds,
    props.showRoads,
    props.showNodes,
    props.showLinks,
    props.showCoverage,
    !!props.gisResultLayers,
    props.showCandidates,
  ],
  paint,
  { deep: true },
);
// 区分覆盖素材变化和显示参数，拖动透明度只更新现有图层。
watch(() => props.deviceCoverages.map(row => [row.sample, row.representation]), (rows, previous) => {
  if (rows.length !== previous.length || rows.some(([sample, mode], index) =>
    sample !== previous[index][0] || mode !== previous[index][1])) paint();
});
watch(() => [props.opacity, props.gisResultLayers, props.deviceCoverages.map(row => [row.visible, row.opacity])],
  refreshLayerVisibility, { deep: true });
// 显示偏好只更新已有图层，保留图片源与当前业务快照。
// 冻结覆盖是不可变大快照，不加入旧深监听，避免遍历每个原生采样点。
watch(() => [props.frozenCoverage, props.frozenCoverageVisible, props.comparisonCoverage], paint);
watch(devicePointFrame, (frame, previous) => {
  if (!!frame !== !!previous) paint();
  else devicePoints.update(frame);
});
watch(() => [props.gisSurface, props.radioWaves, props.picking, radioWaveCanvas.value], syncRadioWaves, { flush: 'post' });
watch(() => props.frozenDeviceStatus, updateStatusDevices);
watch(
  () => props.deploymentConstraints,
  (frame, previous) => {
    updateDeployment();
    if (map && !!frame !== !!previous) {
      if (frame) map.addLayer(deploymentLayer.layer);
      else map.removeLayer(deploymentLayer.layer);
    }
  },
  { deep: true, flush: 'sync' },
);
watch(
  () => props.planningCandidates,
  (frame, previous) => {
    if (!!frame !== !!previous) paint();
    else planningCandidatePoints.update(frame);
  },
  { deep: true, flush: 'sync' },
);
watch(
  () => props.topologyOpacity,
  (value, previous) => {
    // 接入方式变化才需拆分／合并；普通滑块调整复用现有图层。
    if (fullScene.value && (value === undefined) !== (previous === undefined)) paint();
    else if (topologyEnabled.value) updateLinkDisplay();
    else { applyLayerVisibility(); applyCoverageDisplay(); }
  },
);
watch(() => props.coverageDisplay, updateHttpCoverage);
watch(() => props.mockCoverageDisplay, updateMockCoverage);
watch(() => props.deviceCoverageDisplay, updateDeviceCoverage);
watch(() => props.selectedId, locate);
watch(() => props.frozenNetwork?.identity.snapshot_id, () => { if (props.frozenNetwork && !props.readonlySituation) fit(); });
watch(() => props.interferenceProjection ? workbenchMapKey(props.interferenceProjection) : '', () => { if (props.interferenceProjection) fit(); });
watch(
  () => props.planningOverlay?.snapshotId,
  () => {
    if (props.planningOverlay?.snapshotId) fit();
  },
);
watch(() => props.selectedInterferenceId, locate);
function escape(event: KeyboardEvent) {
  if (event.key === 'Escape') {
    clearHoverPreview();
    clearLinkPopup();
  }
  if (props.picking && event.key === 'Escape') pickControls.value.cancel();
}
onMounted(() => window.addEventListener('keydown', escape));
watch(() => [
  props.frozenNetwork?.identity.snapshot_id, props.planningOverlay?.snapshotId,
  props.interferenceProjection && workbenchMapKey(props.interferenceProjection), props.terrainBasemap,
  props.showLinks, props.showCandidates, props.picking, props.links, props.candidateWorkset,
  props.diagnosisLinkStates,
], (current, previous) => {
  if (current.some((item, index) => item !== previous[index])) clearLinkPopup();
});
watch(() => props.selectedLinkId, locate);
watch(() => props.selectedCandidateLinkId, locate);
defineExpose({
  // 任务查看复用地图现有全域定位，仅调整显示范围。
  fit,
  fitAll: fit,
  returnFrozenNetwork: fit,
  focusFrozenCoverage: () => {const source=updateFrozenCoverage()?.getSource(),extent=source?.getExtent();if(map&&source?.getFeatures().length&&extent)map.getView().fit(extent,{padding:[50,50,50,50],maxZoom:13,duration:200});},
  locate,
  locateCandidate,
  locateResource,
  expandResource,
  fitDeviceCoverage,
  retryDeviceCoverage,
});
onBeforeUnmount(() => {
  clearLinkPopup();
  stopRadioWaves();
  hoverAlive = false;
  clearHoverPreview();
  unByKey(hoverViewListeners);
  pickAlive = false;
  clearPickHover();
  pickPress = undefined;
  if (pickClusterListener) unByKey(pickClusterListener);
  unByKey(pickViewListeners);
  window.removeEventListener('keydown', escape);
  faultPulse?.dispose();
  renderedLinks = null;
  renderedCandidates = null;
  renderedImpactLinks = undefined;
  observer?.disconnect();
  if (resizeFrame !== undefined) cancelAnimationFrame(resizeFrame);
  mockCoverageLayers?.dispose();
  renderedCoverage = null;
  deviceLayers.dispose();
  devicePoints.dispose();
  releaseStatusRender?.();
  statusDevices.dispose();
  planningCandidatePoints.dispose();
  candidatePress = undefined;
  deploymentLayer.dispose();
  unByKey(roadClipListener);
  roadManager.dispose();
  clearTerrain();


  clearFrozenCoverage();
  clearComparisonCoverage();
  for (const layer of analysisLinks) { layer.getSource()?.dispose(); layer.dispose(); }
  analysisLinks = [];
  map?.getViewport().removeEventListener('pointerdown', captureReadPress, true);
  releaseDragGuard?.();
  map?.dispose();
});
</script>
<style scoped>
.map-cursor-status {
  position: absolute;
  right: 12px;
  bottom: 4px;
  z-index: 6;
  display: flex;
  flex-wrap: wrap;
  justify-content: flex-end;
  gap: 2px 9px;
  max-width: calc(100% - 24px);
  padding: 3px 8px;
  border: 1px solid #75899e70;
  border-radius: 4px;
  background: #101c2ef2;
  color: #cfdaea;
  font-size: 11px;
  line-height: 15px;
  font-variant-numeric: tabular-nums;
  pointer-events: none;
}
.map-cursor-status > span { white-space: nowrap; }
.map-cursor-status b { color: #fff; font-weight: 600; }
.elevation-tile-warning { position: absolute; top: 12px; left: 12px; z-index: 5; background: #fff; color: #823a2e; padding: 5px 8px; margin: 0; }
.gis-radio-waves { position: absolute; inset: 0; width: 100%; height: 100%; z-index: 1; pointer-events: none; }
.situation-area-caption { position:absolute; bottom:14px; left:50%; transform:translateX(-50%); z-index:5; padding:5px 12px; background:#0c1c2cd9; color:#c8dce9; border-radius:4px; font-size:12px; pointer-events:none; white-space:nowrap; }
.readonly-situation { border: 0; border-radius: 0; }
.readonly-situation :deep(.ol-attribution), .readonly-situation .candidate-map-legend,
.readonly-situation .deployment-map-legend { display: none; }
.deployment-map-legend {
  position: absolute;
  z-index: 3;
  left: 12px;
  top: 40px;
  max-width: 80%;
  background: #12243bea;
  padding: 7px;
  color: #e1c2dc;
  font-size: 11px;
}
.deployment-map-legend button {
  margin-left: 6px;
}
.mock-coverage-notice {
  position: absolute;
  top: 58px;
  left: 20px;
  right: 85px;
  padding: 8px 10px;
  background: #0c1b2de8;
  color: #c4d6e5;
  font-size: 12px;
  line-height: 1.7;
}
.coverage-legend {
  position: absolute;
  left: 16px;
  bottom: 64px;
  padding: 8px;
  background: #102033e8;
  display: flex;
  gap: 10px;
  font-size: 11px;
}
.coverage-legend span {
  display: flex;
  gap: 4px;
  align-items: center;
}
.coverage-legend b {
  width: 14px;
  height: 10px;
}
.picking .map-host {
  cursor: crosshair;
}
.pick-notice {
  position: absolute;
  z-index: 4;
  top: 64px;
  left: 15px;
  max-width: calc(100% - 30px);
  background: #19374fed;
  color: #e2f0ff;
  padding: 10px;
  border: 1px solid #76bae9;
  display: flex;
  flex-wrap: wrap;
  gap: 12px;
  align-items: center;
}
.pick-notice label {
  display: flex;
  gap: 6px;
  align-items: center;
}
.map-wrap {
  width: 100%;
  height: 100%;
  min-height: 350px;
  position: relative;
  overflow: hidden;
  background: radial-gradient(ellipse at 30% 45%, #152e3e, #0b182b 75%);
}
.map-host {
  position: absolute;
  inset: 0;
  background-image:
    linear-gradient(#45627c0a 1px, transparent 1px),
    linear-gradient(90deg, #45627c0a 1px, transparent 1px);
  background-size: 65px 65px;
}
.map-host:focus-visible {
  outline: 2px solid var(--cyan);
  outline-offset: -3px;
}
.map-caption {
  position: absolute;
  top: 17px;
  left: 17px;
  padding: 8px 11px;
  border: 1px solid #33495e;
  border-radius: 4px;
  color: #95b1ca;
  background: #0c1a2be0;
  font-size: 10px;
  display: flex;
  align-items: center;
  gap: 8px;
}
.map-caption span:last-child {
  color: #6c8aa4;
  margin-left: 8px;
}
.map-caption.with-terrain {
  max-width: calc(100% - 100px);
  flex-wrap: wrap;
}
.map-caption .terrain-error {
  color: #f0b972;
}
.map-dot {
  width: 5px;
  height: 5px;
  background: #5bb1c9;
  border-radius: 50%;
}
.map-reset {
  position: absolute;
  right: 16px;
  top: 96px;
  background: #0e2135;
}
.map-watermark {
  position: absolute;
  top: 19%;
  left: 28%;
  font-size: 24px;
  color: #7ba1bb26;
  pointer-events: none;
  letter-spacing: 8px;
}
.map-watermark span {
  display: block;
  letter-spacing: 2px;
  font-size: 8px;
  margin-top: 10px;
  text-align: center;
}
.map-link-popup {
  position: absolute; z-index: 14; width: min(278px, calc(100% - 16px)); max-height: calc(100% - 16px);
  overflow: auto; padding: 9px 11px; box-sizing: border-box;
  background: #112034f5; color: #f4f8ff; border: 1px solid #7b9bb8; border-radius: 6px;
  font-size: 12px; box-shadow: 0 3px 10px #0006;
}
.map-link-popup header { display: flex; justify-content: space-between; align-items: center; gap: 8px; }
.map-link-popup dl { display: grid; grid-template-columns: max-content minmax(0, 1fr); gap: 4px 9px; margin: 6px 0 0; }
.map-link-popup dt { color: #b8ccdf; }
.map-link-popup dd { margin: 0; overflow-wrap: anywhere; }
.link-status-swatch {
  display: inline-block; width: 15px; height: 3px; margin-right: 6px; vertical-align: middle;
}
.map-legend {
  position: absolute;
  bottom: 56px;
  right: 15px;
  display: flex;
  flex-wrap: wrap;
  max-width: calc(100% - 30px);
  box-sizing: border-box;
  gap: 13px;
  padding: 8px 11px;
  background: #0b1a2be8;
  border: 1px solid #2a4156;
  border-radius: 5px;
  font-size: 10px;
  color: #9cb0c8;
  pointer-events: none;
}
.map-legend span {
  display: inline-flex;
  align-items: center;
  gap: 5px;
}
/* 仅扩展 Mock 图例，窄地图内换行，不改变 HTTP 资源图例。 */
.mock-legend {
  max-width: calc(100% - 30px);
  box-sizing: border-box;
  flex-wrap: wrap;
  row-gap: 8px;
}
.mock-legend span {
  white-space: nowrap;
}
/* 说明在地图内受限滚动，按钮独立常驻，避免展开后挡住收起入口。 */
.map-legend-toggle {
  position: absolute;
  right: 15px;
  bottom: 29px;
  background: #0b1a2bf5;
}
.map-legend.collapsible-legend {
  bottom: 69px;
  pointer-events: auto;
  gap: 10px 14px;
  font-size: var(--font-secondary, 13px);
  line-height: 1.4;
  color: #d9e8f4;
  width: min(360px, calc(100% - 30px));
  max-height: min(230px, calc(100% - 140px));
  padding: 9px 12px;
  overflow: auto;
}
.collapsible-legend :deep(.map-link-legend) { font-size: inherit; }

.map-legend.collapsible-legend .cluster-key { font-size: 11px; }
.collapsible-legend span {
  white-space: normal;
  line-height: 1.6;
}
.gis-legend .cluster-key {
  display: inline-grid;
  place-items: center;
  flex: 0 0 auto;
  border-radius: 50%;
  border: 1.5px solid #52a8db;
  background: #143e63;
  color: #e1f2ff;
  font-size: 9px;
  font-style: normal;
  line-height: 1;
}
.gis-legend .station-cluster {
  width: 16px;
  height: 16px;
}
.gis-legend .device-cluster {
  width: 20px;
  height: 20px;
}
.gis-legend .manual-key,
.gis-legend .source-key,
.gis-legend .impact-key {
  width: 12px;
  height: 12px;
  flex: 0 0 auto;
  border-radius: 50%;
}
.gis-legend .manual-key {
  border: 2px solid #dcb976;
  background: #10283d;
}
.gis-legend .source-key {
  border: 1px solid #462e24;
}
.gis-legend .impact-key {
  border: 2px solid;
}
.gis-legend .area-key {
  width: 14px;
  height: 10px;
  flex: 0 0 auto;
  border: 1px solid;
}
.gis-legend .demand-key {
  border-top: 2px dashed #b798e3;
}
.link-key {
  width: 20px;
  flex-shrink: 0;
  border-top: 2px solid #9cb0c8;
}
.link-key.dashed {
  border-top-style: dashed;
}
.link-key.candidate {
  border-top: 1px dashed #8291ab;
}
.map-legend b {
  width: 6px;
  height: 6px;
  border-radius: 50%;
}
.normal {
  background: #45c9af;
}
.warn {
  background: #f0bd67;
}
.fault {
  background: #f27887;
}
.offline {
  background: #8192a8;
}
.compact .region-key {
  display: none;
}
.map-error {
  position: absolute;
  left: 20px;
  top: 60px;
  color: #f0b972;
  background: #302721;
  padding: 8px;
}
/* 候选图例独立标注语义，避免与设备运行状态图例混用。 */
.candidate-map-legend {
  position: absolute;
  left: 18px;
  top: 58px;
  max-width: calc(100% - 36px);
  padding: 8px;
  background: #102638ed;
  color: #c1e7ed;
  font-size: 12px;
  pointer-events: none;
}

.coverage-gray-terrain :deep(.coverage-terrain-layer) { filter: grayscale(1) brightness(.78) contrast(1.05); }
.map-coverage-power-legend { max-height: min(220px, 32vh); overflow: auto; pointer-events: auto; }
.coverage-analysis-controls { position:absolute; z-index:9; left:12px; top:52px; max-width:calc(100% - 80px); }
.coverage-analysis-panel { display:grid; gap:6px; padding:8px; max-height: min(440px, 55vh); overflow:auto; color:#e4edf8; background:#152b3bf5; border-radius:6px; }
.coverage-point-power { position:absolute; z-index:7; bottom:32px; left:12px; pointer-events:none; background:#152b3bf5; color:#fff; padding:4px 8px; border-radius:4px; }

.map-info-dock { position:absolute; right:12px; bottom:5px; z-index:7; display:flex; flex-direction:column;
  align-items:flex-end; gap:4px; max-width:calc(100% - 24px); pointer-events:none; }
.map-info-dock > :is(.map-legend,.map-legend-toggle,.coverage-legend) { position:static; max-width:100%; }
.map-info-dock > .map-legend { max-height:min(190px, 32vh); overflow:auto; pointer-events:auto; }
.map-info-dock > .map-legend-toggle { pointer-events:auto; }
.map-status-line { display:flex; flex-wrap:wrap; justify-content:flex-end; gap:4px; max-width:100%; }
.map-status-line > :is(.map-cursor-status,.situation-area-caption) { position:static; transform:none; max-width:100%; }
.readonly-situation :deep(.ol-zoom) { left:12px; right:auto; top:12px; }
:deep(.ol-attribution) { left:12px; right:auto; bottom:4px; max-width:min(220px, 45%); }
@media (max-width: 530px) {
  .map-info-dock { bottom:26px; }
  .coverage-point-power { bottom:auto; top:90px; }
}
</style>
