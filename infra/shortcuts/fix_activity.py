#!/usr/bin/env python3
"""Rewrite the supplied Sync Activity plist; never copy its embedded API key."""
import argparse
from copy import deepcopy
from pathlib import Path
import plistlib
import re
import uuid


def fix(original):
    workflow = deepcopy(original)
    source = original['WFWorkflowActions']
    def one(name):
        return deepcopy(next(action for action in source if action['WFWorkflowActionIdentifier'] == 'is.workflow.actions.' + name))
    def params(action):
        return action['WFWorkflowActionParameters']
    def identity(action):
        return params(action)['UUID']
    def output(action, name):
        return {'Value': {'Type': 'ActionOutput', 'OutputUUID': identity(action), 'OutputName': name}, 'WFSerializationType': 'WFTextTokenAttachment'}
    def token_text(attachment):
        return {'Value': {'string': '\ufffc', 'attachmentsByRange': {'{0, 1}': attachment['Value']}}, 'WFSerializationType': 'WFTextTokenString'}
    def action(name, **values):
        return {'WFWorkflowActionIdentifier': 'is.workflow.actions.' + name, 'WFWorkflowActionParameters': {'UUID': str(uuid.uuid4()).upper(), **values}}

    capture = action('date', WFDateActionMode='Current Date')
    adjustments = [deepcopy(a) for a in source if a['WFWorkflowActionIdentifier'] == 'is.workflow.actions.adjustdate']
    midnight = next(a for a in adjustments if params(a).get('WFAdjustOperation') == 'Get Start of Day')
    window = next(a for a in adjustments if params(a).get('WFAdjustOperation') == 'Subtract')
    query_end = next(a for a in adjustments if a not in [midnight, window])
    params(midnight)['WFDate'] = token_text(output(capture, 'Captured At'))
    params(window)['WFDate'] = token_text(output(midnight, 'Start of Today'))
    params(window)['WFDuration'] = {'Value': {'Unit': 'days', 'Magnitude': '7'}, 'WFSerializationType': 'WFQuantityFieldValue'}
    params(query_end).update(WFDate=token_text(output(capture, 'Captured At')), WFAdjustOperation='Add',
        WFDuration={'Value': {'Unit': 'days', 'Magnitude': '1'}, 'WFSerializationType': 'WFQuantityFieldValue'})
    health = one('filter.health.quantity')
    params(health).update(WFHKSampleFilteringGroupBy='Hour', WFHKSampleFilteringFillMissing=True,
        WFHKSampleFilteringUnit='count', WFContentItemSortProperty='Start Date', WFContentItemSortOrder='Ascending')
    filters = params(health)['WFContentItemFilter']['Value']['WFActionParameterFilterTemplates']
    filters[:] = [f for f in filters if f['Property'] in ['Type', 'Start Date']]
    dates = next(f for f in filters if f['Property'] == 'Start Date')
    dates['Values'] = {'Date': output(window, 'Window Start'), 'AnotherDate': output(query_end, 'Query End')}
    begin = one('repeat.each')
    params(begin)['WFInput'] = output(health, 'Health Samples')
    repeat_item = {'Value': {'Type': 'Variable', 'VariableName': 'Repeat Item'}, 'WFSerializationType': 'WFTextTokenAttachment'}
    sample_date = action('properties.health.quantity', WFInput=deepcopy(repeat_item), WFContentItemPropertyName='Start Date')
    formatted = one('format.date')
    params(formatted).update(WFDate=token_text(output(sample_date, 'Start Date')), WFDateFormatStyle='Custom', WFDateFormat="yyyy-MM-dd'T'HH':00:00'XXX")
    sample_value = action('properties.health.quantity', WFInput=deepcopy(repeat_item), WFContentItemPropertyName='Value')
    line = one('gettext')
    params(line)['WFTextActionText'] = {'Value': {'string': '\ufffc|\ufffc', 'attachmentsByRange': {
        '{0, 1}': output(formatted, 'Formatted Date')['Value'], '{2, 1}': output(sample_value, 'Value')['Value']}}, 'WFSerializationType': 'WFTextTokenString'}
    finish = deepcopy(next(a for a in source if a['WFWorkflowActionIdentifier'] == 'is.workflow.actions.repeat.each' and params(a)['WFControlFlowMode'] == 2))
    combined = one('text.combine')
    params(combined).update(text=output(finish, 'Repeat Results'), WFTextSeparator='New Lines')
    existing_formats = [deepcopy(a) for a in source if a['WFWorkflowActionIdentifier'] == 'is.workflow.actions.format.date' and params(a).get('WFDateFormatStyle') == 'ISO 8601']
    window_iso, capture_iso = existing_formats
    params(window_iso)['WFDate'] = token_text(output(window, 'Window Start'))
    params(capture_iso)['WFDate'] = token_text(output(capture, 'Captured At'))
    request = one('downloadurl')
    params(request).update(WFURL='https://dacho.me/api/activity/sync', WFHTTPMethod='POST', WFHTTPBodyType='JSON')
    params(request).pop('ShowHeaders', None)
    for item in params(request)['WFHTTPHeaders']['Value']['WFDictionaryFieldValueItems']:
        if item['WFKey']['Value']['string'].lower() == 'x-api-key':
            item['WFValue'] = {'Value': {'string': 'PASTE_YOUR_ACTIVITY_KEY_HERE'}, 'WFSerializationType': 'WFTextTokenString'}
    replacements = {'samples': output(combined, 'Combined Text'), 'windowStart': output(window_iso, 'Formatted Window Start'), 'capturedAt': output(capture_iso, 'Formatted Captured At')}
    for item in params(request)['WFJSONValues']['Value']['WFDictionaryFieldValueItems']:
        key = item['WFKey']['Value']['string']
        if key in replacements: item['WFValue'] = token_text(replacements[key])
    workflow['WFWorkflowActions'] = [capture, midnight, window, query_end, health, begin, sample_date, formatted, sample_value, line, finish, combined, window_iso, capture_iso, request]
    # All pre-existing workflow metadata is kept verbatim.
    assert {k: v for k, v in workflow.items() if k != 'WFWorkflowActions'} == {k: v for k, v in original.items() if k != 'WFWorkflowActions'}
    encoded = plistlib.dumps(workflow)
    assert not re.search(rb'dacho_activity_[A-Za-z0-9_-]+', encoded)
    assert b'ValidEntries' not in encoded and b'CurrentDate' not in encoded
    defined = set()
    def references(value):
        if isinstance(value, dict):
            if value.get('Type') == 'ActionOutput': yield value['OutputUUID']
            for child in value.values(): yield from references(child)
        elif isinstance(value, list):
            for child in value: yield from references(child)
    for a in workflow['WFWorkflowActions']:
        assert all(ref in defined for ref in references(params(a))), 'Dangling or forward action reference'
        if 'UUID' in params(a): defined.add(identity(a))
    return workflow


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('original', type=Path)
    parser.add_argument('output', type=Path)
    args = parser.parse_args()
    result = fix(plistlib.loads(args.original.read_bytes()))
    args.output.write_bytes(plistlib.dumps(result, fmt=plistlib.FMT_XML, sort_keys=False))
    print(f'Created {args.output.name}: {len(result["WFWorkflowActions"])} actions; metadata preserved; no embedded API key.')
