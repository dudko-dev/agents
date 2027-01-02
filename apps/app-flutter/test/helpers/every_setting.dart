// Every setting of this app, each set to a value that is not its default: what the guards of the
// backup are written from (`backup_settings_test.dart`, and the fixture of the web app's restore,
// `flutter_backup_fixtures_test.dart`). A new setting fails them until it has a value here.

import 'package:dudko_agent_app/settings/demo_settings.dart';

const everySetting = <String, Object?>{
  'approvalMode': 'ask-all',
  'thinking': 'low',
  'roleTuning': {
    'smart': {'thinking': 'high'},
    'medium': {'thinking': 'off'},
  },
  'showThoughts': false,
  'maxTotalTokens': 500000,
  'maxToolCalls': 40,
  'maxIterations': 9,
  'maxStepsPerTask': 7,
  'compactionThreshold': 70,
  'summariser': {'provider': 'google', 'id': 'gemini-flash-fake-1'},
  'maxPlanSteps': 5,
  'maxRevisions': 0,
  'helpersPerRun': 1,
  'stepTimeoutSec': 300,
  'autoCompact': false,
  'fastAnswers': true,
  'contextWindowTokens': 64000,
  'enabledSkills': ['trip-planner'],
  'customSkills': [
    {'name': 'old-habit', 'description': 'From before the skills store.', 'content': 'Be brief.'},
  ],
  'learning': false,
  'localSearch': false,
  'semanticSearch': true,
  'semanticProvider': 'google',
  'semanticModel': 'embedding-fake-1',
  'semanticOff': 'device||',
  'egress': false,
  'egressAllow': 'example.com, *.example.org',
  'egressFromChat': ['example.com'],
  'siteKeys': [
    {
      'host': 'api.example.com',
      'headers': ['Authorization'],
      'bearer': true,
      'write': true,
    },
  ],
  'pinnedModels': [
    {'provider': 'anthropic', 'id': 'claude-opus-fake-1'},
  ],
  'recentModels': [
    {'provider': 'google', 'id': 'gemini-flash-fake-1'},
    {'provider': 'anthropic', 'id': 'claude-sonnet-fake-1'},
  ],
  'helpers': false,
  'askUser': false,
  'decision': true,
  'decisionBy': 'device',
  'decisionModel': 'llama-fake-8b',
  'showToolCalls': false,
  'showUsage': false,
  'history': false,
  'filesPanel': false,
  'chatSearch': false,
  'fileSearch': false,
  'messageLimit': false,
  'thinkingChip': false,
  'attachments': false,
  'dictation': false,
  'commands': false,
  'orchestrate': false,
  'contextMeter': false,
  'mcp': false,
  'mcpApps': false,
  'selfSettings': false,
  'selfSettingsOff': ['set_setting'],
  'webSearch': true,
  'searchProvider': 'google',
  'searchModel': 'gemini-search-fake-1',
  'runJs': false,
  'runSql': false,
  'workspace': false,
  'imageGeneration': false,
  'imageProvider': 'device',
  'imageModel': 'gpt-image-fake-1',
  'pictures': 'draw',
  'sttProvider': 'openai',
  'sttModel': 'whisper-fake-1',
  'sttEngine': 'device',
  'deviceSttModel': 'whisper-small',
  'deviceImageModel': 'sana-sprint-0.6b',
  'dictationEngine': 'platform',
  'readAloud': false,
  'readAloudEngine': 'model',
  'readModel': 'supertonic-3',
  'readModelVoice': 'F2',
  'ttsProvider': 'google',
  'ttsModel': 'tts-fake-1',
  'ttsVoice': 'Kore',
  'deviceVoice': 'Anna|de-DE',
  'lang': 'de',
  'skin': 'default',
  'preset': 'paper',
  'theme': 'light',
  'voiceChat': false,
  'voiceChatWay': 'chain',
  'voiceChatName': 'Friend',
  'voiceChatSilenceMinutes': 5,
  'voiceChatMaxMinutes': 60,
  'voiceChatStrict': true,
  'voiceTurnsBargeInMode': 'confirmed',
  'voiceTurnsBargeIn': true,
  'voiceChatAutopilot': false,
  'voiceChatAutopilotSeenVersion': 2,
  'voiceChatConsent': ['provider:google'],
  'voiceChatTasks': false,
  'voiceChatTaskTokens': 250000,
};

/// The role choices and the fine settings of models, beside the settings.
const everyRoleChoice = <String, Object?>{
  'roles': {
    'smart': {'provider': 'google', 'id': 'gemini-pro-fake-1'},
    'medium': {'provider': 'openai', 'id': 'gpt-fake-1'},
    'cheap': {'provider': 'local:gw1', 'id': 'llama-fake-8b'},
  },
  'across': true,
  'chat': {'provider': 'google', 'id': 'gemini-pro-fake-1'},
};

const everyTuning = <String, Object?>{
  'google|gemini-pro-fake-1': {'window': 200000, 'thinking': 'high', 'outputCap': 8000},
  'local:gw1|llama-fake-8b': {
    'thinking': {'budget': 2048},
    'tools': 'prompted',
  },
};

/// Every key of [baseSettings] has a value here, none of them the default.
Map<String, Object?> everySettingChecked() {
  final missing = defaultSettings.keys.toSet().difference(everySetting.keys.toSet());
  final unknown = everySetting.keys.toSet().difference(defaultSettings.keys.toSet());
  if (missing.isNotEmpty || unknown.isNotEmpty) {
    throw StateError(
      'test/helpers/every_setting.dart: a value for $missing, none for $unknown; then say what '
      'the web app does with it (apps/app/tests/backup-settings.test.ts)',
    );
  }
  return everySetting;
}
