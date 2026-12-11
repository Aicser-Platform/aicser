"""Aicser Media Generation Plug-in.

Contributes AI Skills for images (posters, covers, illustrations, storyboard frames) and short-form video
planning (ads, UGC, talking-head, explainers). The manifest imports nothing heavy: skills load on first use.
Off by default: an administrator enables it once an image provider key is configured (air-gapped installs
can still use the storyboard skill, which needs no network).
"""

manifest = {
    "id": "media_gen",
    "name": "Media Generation",
    "version": "1.0.0",
    "api_version": "1",
    "description": "Generate images and plan short videos from a brief or script",
    "author": "Aicser Core Team",
    "homepage": "https://aicser.com",
    "requires_feature": None,
    "default_enabled": False,
    "contributions": [
        {
            "kind": "ai_skill",
            "skill_name": "generate_image",
            "description": (
                "Generate an image from a text prompt: posters, covers, illustrations, product shots or storyboard "
                "frames. Inputs: prompt, optional style, size (1024x1024, 1024x1536, 1536x1024) and count (1-4)."
            ),
            "permission_code": "ai:use",
            "target": "aicser_plugin_media_gen.skills:generate_image",
        },
        {
            "kind": "ai_skill",
            "skill_name": "plan_short_video",
            "description": (
                "Turn a brief or script into a timed short-video storyboard (scenes, shots, voice-over, captions, "
                "on-screen text) for ads, UGC, talking-head or explainer formats. Works offline."
            ),
            "permission_code": "ai:use",
            "target": "aicser_plugin_media_gen.skills:plan_short_video",
        },
    ],
}
