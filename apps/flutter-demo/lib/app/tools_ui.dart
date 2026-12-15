// Settings → App and data → Tools, as the app has it (`ui/Settings.tsx`' `ToolsSection`): a card
// per tool the person can switch off - here "Run JavaScript" (`run_js`, the core's sandbox) and
// "SQL tables" (`run_sql`, `sql_tables`, `sql_load_file`): the demo has no switch for its files.
// OFF MEANS ABSENT: the agent does not get the tool, and the instruction does not name it.
import 'package:material_ui/material_ui.dart';

import '../settings/controls.dart';
import '../settings/look.dart';
import 'controls.dart';

/// The app's words (`set.tools`, `set.toolsLead`, `set.runJs`, `set.runJsLead`, `set.runSql`,
/// `set.runSqlLead`).
const toolsTitle = 'Tools';
const toolsLead =
    'What the assistant can use in this browser. All of them are free and run here. Switch one '
    'off and the assistant does not get it at all.';
const runJsName = 'Run JavaScript';
const runJsLead =
    'Small programs in a sandbox for exact results: arithmetic, dates, counting, parsing. A '
    'program has no network access.';
const runSqlName = 'SQL tables';
const runSqlLead =
    'A database in memory for data in rows and columns: totals, grouping, ranking. Its tables '
    'last for one task.';

/// run_js's limits, the app's (`use-app-agent.ts`' `SANDBOX_LIMITS`): small programs, exact
/// results.
const sandboxTimeoutMs = 10000;
const sandboxMemoryLimitBytes = 64 * 1024 * 1024;
const sandboxMaxOutputChars = 8000;
const sandboxMaxCodeChars = 20000;

/// "How you compute", the app's (`instructions.ts`' `computeLines`), by the tools on, and its
/// line for a CSV or JSON file of the workspace (`dataFilesLine`) - with both off, nothing.
String computeInstruction({required bool runJs, required bool runSql}) {
  if (!runJs && !runSql) return '';
  const js =
      '- When a result must be exact or the work is mechanical, write a small JavaScript program '
      'and run it with run_js instead of working it out in prose: arithmetic and statistics, dates '
      'and units, counting, sorting, deduplicating and grouping, parsing and transforming JSON, CSV '
      'or text, regular expressions, checking your own answer, generating structured data, batch '
      'work over many items.\n';
  final sql =
      '- For data in rows and columns use run_sql (SQLite in memory; the tables last for the '
      'current task only): joins, GROUP BY, window functions, ranking, pivots, deduplication over '
      'many rows.${runJs ? ' Use run_js for shaping text and JSON and for algorithms. When the '
                'answer matters, check one with the other.' : ''}\n';
  final small = runJs && runSql
      ? '- Keep programs and queries small, print or select only what the answer needs, and never '
            'paste large data back into the chat. Do not run code for what a sentence answers.\n'
      : runJs
      ? '- Keep programs small, print only what the answer needs, and never paste large data back '
            'into the chat. Do not run code for what a sentence answers.\n'
      : '- Keep queries small, select only what the answer needs, and never paste large data back '
            'into the chat. Do not run a query for what a sentence answers.\n';
  final data = runSql && runJs
      ? '- For data in a CSV or JSON file, load it with sql_load_file and query it with run_sql, '
            'or read it in a program with await fs.readFile(path). Do not copy a large file into '
            'the chat or into the code.\n'
      : runSql
      ? '- For data in a CSV or JSON file, load it with sql_load_file and query it with run_sql. '
            'Do not copy a large file into the chat.\n'
      : '- For data in a CSV or JSON file, read it in a program with await fs.readFile(path). Do '
            'not copy a large file into the chat or into the code.\n';
  return 'How you compute:\n${runJs ? js : ''}${runSql ? sql : ''}$small'
      '- Tell the user the result in words; they can open your tool calls to see the code.\n'
      '$data';
}

/// The lines with SQL on and run_js off.
final sqlInstruction = computeInstruction(runJs: false, runSql: true);

/// The lines with both on (the default).
final computeAllInstruction = computeInstruction(runJs: true, runSql: true);

class ToolsSection extends StatelessWidget {
  const ToolsSection({
    super.key,
    required this.runJs,
    required this.onRunJs,
    required this.runSql,
    required this.onRunSql,
  });
  final bool runJs;
  final ValueChanged<bool> onRunJs;
  final bool runSql;
  final ValueChanged<bool> onRunSql;

  @override
  Widget build(BuildContext context) {
    return KeyedSubtree(
      key: const ValueKey('tools-setting'),
      child: AppSection(
        title: toolsTitle,
        children: [
          const Lead(toolsLead),
          _ToolRow(id: 'runjs', name: runJsName, lead: runJsLead, value: runJs, onChanged: onRunJs),
          _ToolRow(
            id: 'runsql',
            name: runSqlName,
            lead: runSqlLead,
            value: runSql,
            onChanged: onRunSql,
          ),
        ],
      ),
    );
  }
}

/// A tool's card (`section.card.tier`): its name, its switch, a sentence about it.
class _ToolRow extends StatelessWidget {
  const _ToolRow({
    required this.id,
    required this.name,
    required this.lead,
    required this.value,
    required this.onChanged,
  });
  final String id;
  final String name;
  final String lead;
  final bool value;
  final ValueChanged<bool> onChanged;

  @override
  Widget build(BuildContext context) {
    final look = DemoLook.read(context);
    return AppCard(
      key: ValueKey('$id-setting'),
      child: Gapped(
        gap: 6,
        children: [
          ConstrainedBox(
            constraints: const BoxConstraints(minHeight: 44),
            child: Row(
              children: [
                // `h3.across__name.tier__name`: the h3's 1.17em and margins, 650, accent-strong.
                Expanded(
                  child: Padding(
                    padding: const EdgeInsets.symmetric(vertical: 18.72),
                    child: Text(
                      name,
                      style: look.text(
                        size: 18.72,
                        weight: const FontWeight(650),
                        color: look.accentStrong,
                      ),
                    ),
                  ),
                ),
                const SizedBox(width: 12),
                AppSwitch(
                  key: ValueKey('$id-switch'),
                  value: value,
                  onChanged: onChanged,
                  semanticLabel: name,
                ),
              ],
            ),
          ),
          Lead(lead),
        ],
      ),
    );
  }
}
