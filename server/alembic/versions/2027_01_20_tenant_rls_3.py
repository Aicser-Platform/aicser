"""Row-level security, group 3: conversations with the AI and their messages, team chat, and Office files.

These tables have no organization column of their own (or rows reach outside it), so each rule follows what the app
already treats as the boundary:
- conversation: its project belongs to one of the person's organizations, or the person is in its metadata (owner,
  created_by or shared_with: the ids the app writes there). The metadata is text, so it is matched as text: a JSON
  cast would make one malformed row fail every read.
- message, chat_node: their conversation is visible.
- chat_messages, chat_members, chat_files: their channel is visible (chat_channels, group 2); chat_reactions: their
  message is.
- office_file_shares: the organization's own, shares to the person, and public links.
- office_files: the organization's, the person's own, and files actively shared with them or by a public link.
  (Shares never refer back to files, so the two policies can't loop.)

Same settings as groups 1 and 2 (2027_01_18_tenant_rls): app.rls = 'system' for work without a person.

Revision ID: 2027_01_20_tenant_rls_3
Revises: 2027_01_19_tenant_rls_2
"""

from alembic import op

revision = "2027_01_20_tenant_rls_3"
down_revision = "2027_01_19_tenant_rls_2"
branch_labels = None
depends_on = None

SYSTEM = "current_setting('app.rls', true) = 'system'"
ORGS = "(SELECT unnest(aicser_rls_orgs()))"
ME = "(SELECT unnest(aicser_rls_user_ids()))"

RULES = {
    "conversation": (
        f"{SYSTEM} OR project_id IN (SELECT id FROM projects WHERE organization_id IN {ORGS}) "
        f"OR EXISTS (SELECT 1 FROM unnest(aicser_rls_user_ids()) AS me(id) WHERE json_metadata LIKE '%' || me.id::text || '%')"
    ),
    "message": f"{SYSTEM} OR conversation_id IN (SELECT id FROM conversation) OR user_id IN {ME}",
    "chat_node": f"{SYSTEM} OR conversation_id IN (SELECT id FROM conversation)",
    "chat_messages": f"{SYSTEM} OR channel_id IN (SELECT id FROM chat_channels)",
    "chat_members": f"{SYSTEM} OR channel_id IN (SELECT id FROM chat_channels)",
    "chat_files": f"{SYSTEM} OR channel_id IN (SELECT id FROM chat_channels)",
    "chat_reactions": f"{SYSTEM} OR message_id IN (SELECT id FROM chat_messages)",
    "office_file_shares": (
        f"{SYSTEM} OR organization_id IN {ORGS} OR person_id IN {ME} "
        "OR (target = 'link' AND link_access = 'public' AND status = 'active')"
    ),
    "office_files": (
        f"{SYSTEM} OR organization_id IN {ORGS} OR (organization_id IS NULL AND user_id IN {ME}) "
        f"OR id IN (SELECT file_id FROM office_file_shares WHERE status = 'active' "
        f"AND (person_id IN {ME} OR (target = 'link' AND link_access = 'public')))"
    ),
}


def upgrade():
    for table, rule in RULES.items():
        op.execute(f"""
DO $$ BEGIN
  IF to_regclass('public.{table}') IS NOT NULL THEN
    EXECUTE 'ALTER TABLE public.{table} ENABLE ROW LEVEL SECURITY';
    EXECUTE 'ALTER TABLE public.{table} FORCE ROW LEVEL SECURITY';
    EXECUTE 'DROP POLICY IF EXISTS aicser_tenant ON public.{table}';
    EXECUTE $p$CREATE POLICY aicser_tenant ON public.{table} FOR ALL USING ({rule}) WITH CHECK ({rule})$p$;
  END IF;
END $$""")


def downgrade():
    for table in RULES:
        op.execute(f"""
DO $$ BEGIN
  IF to_regclass('public.{table}') IS NOT NULL THEN
    EXECUTE 'DROP POLICY IF EXISTS aicser_tenant ON public.{table}';
    EXECUTE 'ALTER TABLE public.{table} NO FORCE ROW LEVEL SECURITY';
    EXECUTE 'ALTER TABLE public.{table} DISABLE ROW LEVEL SECURITY';
  END IF;
END $$""")
