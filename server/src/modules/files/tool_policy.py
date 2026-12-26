"""Which Files routes tools may call. Reading files, templates and readings is open to agents; making or
changing templates and starting readings are workspace changes; approving a reading writes rows into
an app table, so it asks. Uploads come from people (or a drive inbox), not from agents."""

from src.core.route_catalog import hidden, tool
from src.core.tool_registry import ToolTier as T

_SKU = "analyze"

ROUTES = {
    "files.upload_files": hidden("People upload files in Drive; agents work with files already there."),
    "files.inbox_address": tool(T.READ, "The project's email address for files: attachments forwarded to it are "
                                "read like uploads (if the install has inbound email).", sku=_SKU),
    "files.inbound_email": hidden("The mail provider's inbound webhook."),
    "files.list_files": tool(T.READ, "Files uploaded to the project and what each became: kind (data, document, form), "
                             "doc_type (invoice, receipt, contract…), status (queued, processing, ready, needs_review, "
                             "failed) and links to the dataset, knowledge document or extraction.", sku=_SKU),
    "files.get_file": tool(T.READ, "One uploaded file: its lane, triage reason, pages, OCR engine, and its latest "
                           "reading with a template.", sku=_SKU),
    "files.download_file": hidden("Downloads the original bytes for a person's browser."),
    "files.replace_content": hidden("A new version saved from Aicser Desktop's Drive folder (the person's own edit)."),
    "files.update_file": tool(T.WORKSPACE, "Rename an uploaded file or send it down another lane: kind=data|document|form, "
                              "or doc_type=invoice|receipt|… to read it as that kind of document (reprocesses it).", sku=_SKU),
    "files.reprocess_file": tool(T.WORKSPACE, "Run triage and the file's lane again, e.g. after a failure.", sku=_SKU),
    "files.delete_file": hidden("Deleting uploads is done by a person in Drive."),
    "files.files_bin": hidden("The Drive bin, for a person restoring or deleting for good."),
    "files.transfer_file": hidden("Moving a file between My files and a project is done by a person in Drive."),
    "files.restore_file": tool(T.INTERNAL, "Undo deleting an uploaded file.", sku=_SKU),
    "files.extract_file": tool(T.WORKSPACE, "Read a file's fields with an extraction template (template_id) or a "
                               "built-in starter (starter=invoice, receipt, payslip, bank_statement, purchase_order, "
                               "delivery_note, contract, id_document). Runs in the background; poll get_extraction.", sku=_SKU),
    "files.list_starter_templates": tool(T.READ, "Built-in extraction templates and the fields each reads.", sku=_SKU),
    "files.list_templates": tool(T.READ, "The project's extraction templates: fields, line items, checks, review "
                                 "threshold and how many readings wait for review.", sku=_SKU),
    "files.get_template": tool(T.READ, "One extraction template with its accuracy: per field, how often people "
                               "corrected what was read.", sku=_SKU),
    "files.create_template": tool(T.WORKSPACE, "Make an extraction template, from a starter and/or fields "
                                  "[{name, label, type, required, hint, choices}], line_items {name, fields}, checks "
                                  "[{expr: 'total == subtotal + tax', message}] and plain-word instructions.", sku=_SKU),
    "files.update_template": tool(T.WORKSPACE, "Change a template's fields, instructions, checks or review threshold "
                                  "(review_below 0–1; 1.01 = always review). Keeps a new version.", sku=_SKU),
    "files.delete_template": hidden("Deleting templates is done by a person."),
    "files.list_packages": tool(T.READ, "Ready-made assistants (accounts_payable, expenses): a reading template wired "
                                "to a workflow app, and whether each is set up here.", sku=_SKU),
    "files.set_up_package": tool(T.INTERNAL, "Set up an assistant in the project: makes its reading template and its "
                                 "app (bills to approve and pay, or expense claims). Needs an admin.", sku=_SKU),
    "files.list_extractions": tool(T.READ, "Readings of files with templates; status=needs_review is the review queue.",
                                   sku=_SKU),
    "files.get_extraction": tool(T.READ, "One reading: values, per-field confidence with the words and page they came "
                                 "from, and the checks.", sku=_SKU),
    "files.review_extraction": tool(T.INTERNAL, "Approve (with corrected values) or reject a reading; approved rows go "
                                    "into the template's app table.", sku=_SKU),
    "files.collect_extraction": tool(T.INTERNAL, "Write an approved reading into the template's app table.", sku=_SKU),
}
