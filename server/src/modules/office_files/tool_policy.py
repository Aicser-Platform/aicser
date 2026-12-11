"""Which Docs and Slides routes tools may call.

Creating, reading and editing go through the structured tools (docs_create / docs_read /
docs_edit, slides_create / slides_read / slides_edit in agent_tools.py), which speak Markdown and
slide outlines and keep a version before every change; the raw routes that move the editor's
JSON stay hidden. Sharing with people asks first; a view link may reach outside the company and
asks every time; share approvals are an owner's or admin's call.
"""

from src.core.route_catalog import hidden, tool
from src.core.tool_registry import ToolTier as T

_EDITOR = "Moves the editor's raw JSON; tools use the docs_* and slides_* tools."
_ADMIN = "An organization owner or admin decides share approvals in Aicser."
_REMOTE = "The phone remote for presenting, in the browser."
_SKU = "analyze"

ROUTES = {
    "office_files.list_files": tool(T.READ, "Documents (kind=document) or presentations (kind=presentation) the person "
                                    "can open in Docs and Slides: title, owner, size and when changed. q searches titles and the text "
                                    "inside; links_to=<file id> lists the ones that link to that file (backlinks).", sku=_SKU),
    "office_files.create_file": hidden("Covered by the docs_create and slides_create tools."),
    "office_files.design_slide": hidden("The editor's slide designs; the Agent designs slides with slides_create / slides_edit."),
    "office_files.get_file": hidden("Covered by the docs_read and slides_read tools."),
    "office_files.update_file": hidden(_EDITOR),
    "office_files.delete_file": hidden("Deleting is done by a person in Docs or Slides."),
    "office_files.restore_file": tool(T.INTERNAL, "Undo the deletion of a document or presentation.", sku=_SKU),
    "office_files.duplicate_file": tool(T.WORKSPACE, "Make the person's own copy of a document or presentation.",
                                        sku=_SKU),
    "office_files.list_file_versions": hidden("Covered by the office_file_versions tool."),
    "office_files.restore_file_version": hidden("Covered by the office_restore_version tool."),
    "office_files.get_shares": tool(T.READ, "Who a document or presentation is shared with, and its view link.",
                                    sku=_SKU),
    "office_files.list_people": tool(T.READ, "People in the organization a file can be shared with.", sku=_SKU),
    "office_files.share_with_person": tool(T.INTERNAL, "Share a document or presentation with a person in the "
                                           "organization (view or edit); it may wait for an admin's approval.",
                                           sku=_SKU),
    "office_files.set_link": tool(T.EXTERNAL, "Turn on a file's view link, for the organization or for anyone with "
                                  "the link; it may wait for an admin's approval.", sku=_SKU),
    "office_files.stop_share": tool(T.INTERNAL, "Stop a person's access to a file, or turn its link off.", sku=_SKU),
    "office_files.list_approvals": hidden(_ADMIN), "office_files.approve": hidden(_ADMIN),
    "office_files.decline": hidden(_ADMIN),
    "office_files.open_link": hidden("Opens a view link for its viewer."),
    "office_files.start_remote": hidden(_REMOTE), "office_files.remote_state": hidden(_REMOTE),
    "office_files.remote_commands": hidden(_REMOTE), "office_files.end_remote": hidden(_REMOTE),
    "office_files.phone_view": hidden(_REMOTE), "office_files.phone_press": hidden(_REMOTE),
    "office_files.list_comments": tool(T.READ, "The comments on a document: threads on quoted words, replies, "
                                       "whether each is resolved.", sku=_SKU),
    "office_files.add_comment": tool(T.INTERNAL, "Comment on a document or reply in a thread (quote = the words "
                                     "it is about).", sku=_SKU),
    "office_files.update_comment": hidden("Editing or resolving comments is done by people in Docs."),
    "office_files.delete_comment": hidden("Deleting comments is done by people in Docs."),
    "office_files.name_version": hidden("A person names a version in the editor's history."),
    "office_files.get_file_version": hidden("The editor's history preview; docs_read and slides_read cover the current file."),
    "office_files.my_marks": hidden("A person's own kept signature; only they use it."),
    "office_files.keep_my_mark": hidden("A person keeps their own signature in Docs."),
    "office_files.forget_my_mark": hidden("A person removes their own kept signature in Docs."),
    "office_files.list_seals": hidden("A person reads the marks on a document in Docs."),
    "office_files.seal_file": hidden("A person applies their own signature, stamp, or thumbprint in Docs."),
    "office_files.revise_file": hidden("A person starts a new version after a document is signed."),
    "office_files.get_signing": hidden("A person reads who was asked to sign a document in Docs."),
    "office_files.send_signing": hidden("A person sends a document for signature in Docs."),
    "office_files.act_signing": hidden("A person applies their own mark, or declines, in Docs."),
    "office_files.guest_view": hidden("An invited guest reads the version they were asked to sign."),
    "office_files.guest_code": hidden("An invited guest asks for a code at their own address."),
    "office_files.guest_act": hidden("An invited guest applies their own mark, or declines."),
}
