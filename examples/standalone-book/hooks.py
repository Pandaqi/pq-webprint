"""Small hook examples for the standalone book."""

from pathlib import Path


def transform_book(context):
    context.book.extra["example_hook"] = True
    return context.book


def pdf_head(context):
    return '<meta name="bookpipe-example" content="pdf_head hook">'


def pdf_slot(context):
    text = context.data["text"]
    if context.slot == "afterFrontMatter":
        return text + '<p class="example-note">The pdf_slot hook added this line.</p>'
    return text


def epub_css(context):
    return ".example-note { letter-spacing: 0.01em; }"


def epub_slot(context):
    text = context.data["text"]
    if context.slot == "afterFrontMatter":
        return text + "\n\n*The epub_slot hook added this line.*"
    return text


def after_artifact(context):
    artifact = Path(context.data.get("artifact", ""))
    print(f"after_artifact hook: {context.stage} ({context.lang}) -> {artifact.name}")
