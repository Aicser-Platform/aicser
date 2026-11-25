"""Which Recordings routes tools may call: agents find and read recordings (what was said and done) and make documents
from them. Recording, sharing, cutting and deleting are the person's."""

from src.core.route_catalog import hidden, tool
from src.core.tool_registry import ToolTier as T

_SKU = "analyze"

ROUTES = {
    "recordings.create_recording": hidden("The recorder, in the person's browser."),
    "recordings.put_part": hidden("The recorder, sending video."),
    "recordings.put_audio": hidden("The recorder, sending voice."),
    "recordings.add_step": hidden("The recorder, marking a moment."),
    "recordings.finish_recording": hidden("The recorder, when it stops."),
    "recordings.list_recordings": tool(T.READ, "Screen recordings the person may watch: title, length, whether there is a transcript.", sku=_SKU),
    "recordings.get_recording": tool(T.READ, "One recording: what was said (transcript with times), its steps, summary, chapters and "
                                     "the documents made from it.", sku=_SKU, untrusted_output=True),
    "recordings.play_recording": hidden("Video for the person's browser."),
    "recordings.download_recording": hidden("The video file for the person's browser."),
    "recordings.recording_image": hidden("A step's picture for the person's browser."),
    "recordings.update_recording": hidden("Renaming, sharing and cutting are the person's."),
    "recordings.delete_recording": hidden("Deleting is the person's."),
    "recordings.restore_recording": hidden("Undo of a person's delete."),
    "recordings.make_document": tool(T.INTERNAL, "Make a step-by-step document (SOP) with pictures in Docs from a recording: ai=true writes "
                                     "it from what was said and done (instructions: audience, tone, language).", sku=_SKU),
}
