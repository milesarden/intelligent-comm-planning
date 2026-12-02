"""保存首次转正时的正式配置快照，历史方案保持原状。"""
from alembic import op
import sqlalchemy as sa

revision = "0024_plan_confirmed_config"
down_revision = "0023_local_identity_system"
branch_labels = depends_on = None


def upgrade() -> None:
    op.add_column("planning_plans", sa.Column("confirmed_configuration", sa.JSON(), nullable=True))


def downgrade() -> None:
    raise RuntimeError("正式配置快照须保留，不允许破坏性降级，请恢复升级前备份")
