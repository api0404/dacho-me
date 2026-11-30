import plistlib
from pathlib import Path
import unittest


class ActivityShortcutTests(unittest.TestCase):
    def test_hourly_group_label_and_capture_contract(self):
        workflow = plistlib.loads(Path(__file__).with_name('Sync-Activity_unsigned.shortcut').read_bytes())
        actions = workflow['WFWorkflowActions']
        params = lambda action: action['WFWorkflowActionParameters']
        named = lambda name: [a for a in actions if a['WFWorkflowActionIdentifier'] == 'is.workflow.actions.' + name]
        capture, = named('date')
        self.assertEqual(params(capture)['WFDateActionMode'], 'Current Date')
        health, = named('filter.health.quantity')
        self.assertEqual(params(health)['WFHKSampleFilteringGroupBy'], 'Hour')
        self.assertTrue(params(health)['WFHKSampleFilteringFillMissing'])
        hour_format, = [a for a in named('format.date') if params(a)['WFDateFormatStyle'] == 'Custom']
        self.assertEqual(params(hour_format)['WFDateFormat'], "yyyy-MM-dd'T'HH':00:00'XXX")
        # The hour label is derived from this Repeat Item's Start Date, never capture time.
        source_id = params(hour_format)['WFDate']['Value']['attachmentsByRange']['{0, 1}']['OutputUUID']
        source, = [a for a in actions if params(a).get('UUID') == source_id]
        self.assertEqual(params(source)['WFContentItemPropertyName'], 'Start Date')
        self.assertEqual(params(source)['WFInput']['Value']['VariableName'], 'Repeat Item')
        # The step value remains a direct property reference without number rounding.
        line, = named('gettext')
        value_id = params(line)['WFTextActionText']['Value']['attachmentsByRange']['{2, 1}']['OutputUUID']
        value, = [a for a in actions if params(a).get('UUID') == value_id]
        self.assertEqual(params(value)['WFContentItemPropertyName'], 'Value')
        self.assertEqual(params(value)['WFInput']['Value']['VariableName'], 'Repeat Item')
        request, = named('downloadurl')
        fields = {item['WFKey']['Value']['string']: item for item in params(request)['WFJSONValues']['Value']['WFDictionaryFieldValueItems']}
        captured_format_id = fields['capturedAt']['WFValue']['Value']['attachmentsByRange']['{0, 1}']['OutputUUID']
        captured_format, = [a for a in actions if params(a).get('UUID') == captured_format_id]
        self.assertEqual(params(captured_format)['WFDate']['Value']['attachmentsByRange']['{0, 1}']['OutputUUID'], params(capture)['UUID'])
        self.assertFalse(any(named(name) for name in ['conditional', 'appendvariable', 'round', 'previewdocument']))
        self.assertEqual(params(request)['WFURL'], 'https://dacho.me/api/activity/sync')
