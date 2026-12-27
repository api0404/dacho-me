#!/usr/bin/env python3
"""Build the three unsigned sleep Shortcuts. They contain no address and no key."""
import argparse
import plistlib
import uuid
from pathlib import Path

EVENTS = ("closed", "opened", "alarm")


def build(event):
    def identifier(name):
        # Stable identifiers keep rebuilt files identical.
        return str(uuid.uuid5(uuid.NAMESPACE_OID, f"sleep-{event}-{name}")).upper()

    def action(kind, name, **values):
        return {"WFWorkflowActionIdentifier": "is.workflow.actions." + kind,
                "WFWorkflowActionParameters": {"UUID": identifier(name), **values}}

    def output(name, label):
        return {"Type": "ActionOutput", "OutputUUID": identifier(name), "OutputName": label}

    def attachment(name, label):
        return {"Value": output(name, label), "WFSerializationType": "WFTextTokenAttachment"}

    def text(value):
        return {"Value": {"string": value}, "WFSerializationType": "WFTextTokenString"}

    def variable(name, label):
        return {"Value": {"string": "\ufffc", "attachmentsByRange": {"{0, 1}": output(name, label)}},
                "WFSerializationType": "WFTextTokenString"}

    def dictionary(key, value):
        return {"Value": {"WFDictionaryFieldValueItems": [{"WFItemType": 0, "WFKey": text(key), "WFValue": value}]},
                "WFSerializationType": "WFDictionaryFieldValue"}

    return {
        "WFWorkflowMinimumClientVersionString": "900",
        "WFWorkflowMinimumClientVersion": 900,
        "WFWorkflowClientVersion": "2302.0.4",
        "WFWorkflowIcon": {"WFWorkflowIconStartColor": 1440408063, "WFWorkflowIconGlyphNumber": 59746},
        "WFWorkflowTypes": [],
        "WFWorkflowInputContentItemClasses": [],
        "WFWorkflowOutputContentItemClasses": [],
        "WFWorkflowHasOutputFallback": False,
        "WFWorkflowHasShortcutInputVariables": False,
        # The setup code is "<address>|<key>" and is pasted once during import.
        "WFWorkflowImportQuestions": [{
            "ActionIndex": 0, "Category": "Parameter", "ParameterKey": "WFTextActionText",
            "Text": "Paste the setup code from Settings, Sleep.", "DefaultValue": "",
        }],
        "WFWorkflowActions": [
            action("gettext", "code", WFTextActionText=""),
            action("text.split", "parts", text=attachment("code", "Text"),
                   WFTextSeparator="Custom", WFTextCustomSeparator="|"),
            action("getitemfromlist", "address", WFInput=attachment("parts", "Split Text"),
                   WFItemSpecifier="First Item"),
            action("getitemfromlist", "key", WFInput=attachment("parts", "Split Text"),
                   WFItemSpecifier="Last Item"),
            action("downloadurl", "request", WFURL=variable("address", "Item from List"),
                   WFHTTPMethod="POST", ShowHeaders=True, WFHTTPBodyType="JSON",
                   WFHTTPHeaders=dictionary("x-api-key", variable("key", "Item from List")),
                   WFJSONValues=dictionary("event", text(event))),
        ],
    }


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("output", type=Path)
    directory = parser.parse_args().output
    for event in EVENTS:
        path = directory / f"Sleep-{event}_unsigned.shortcut"
        path.write_bytes(plistlib.dumps(build(event), fmt=plistlib.FMT_XML, sort_keys=False))
        print("Created", path.name)
