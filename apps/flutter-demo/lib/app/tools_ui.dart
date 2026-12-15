// Settings → App and data → Tools, as the app has it (`ui/Settings.tsx`' `ToolsSection`): a card
// per tool the person can switch off - here only "SQL tables" (`run_sql`, `sql_tables`,
// `sql_load_file`): the demo has no run_js and no switch for its files. OFF MEANS ABSENT: the
// agent does not get the tools, and the instruction does not name them.
import 'package:material_ui/material_ui.dart';

import '../settings/controls.dart';
import '../settings/look.dart';
import 'controls.dart';

/// The app's words (`set.tools`, `set.toolsLead`, `set.runSql`, `set.runSqlLead`).
const toolsTitle = 'Tools';
const toolsLead =
    'What the assistant can use in this browser. All of them are free and run here. Switch one '
    'off and the assistant does not get it at all.';
const runSqlName = 'SQL tables';
const runSqlLead =
    'A database in memory for data in rows and columns: totals, grouping, ranking. Its tables '
    'last for one task.';

/// "How you compute", the app's (`instructions.ts`' `computeLines` with run_js off and SQL on),
/// and its line for a CSV or JSON file of the workspace (`dataFilesLine`) - with SQL off, none.
const sqlInstruction =
    'How you compute:\n'
    '- For data in rows and columns use run_sql (SQLite in memory; the tables last for the '
    'current task only): joins, GROUP BY, window functions, ranking, pivots, deduplication over '
    'many rows.\n'
    '- Keep queries small, select only what the answer needs, and never paste large data back '
    'into the chat. Do not run a query for what a sentence answers.\n'
    '- Tell the user the result in words; they can open your tool calls to see the code.\n'
    '- For data in a CSV or JSON file, load it with sql_load_file and query it with run_sql. Do '
    'not copy a large file into the chat.\n';

class ToolsSection extends StatelessWidget {
  const ToolsSection({super.key, required this.runSql, required this.onRunSql});
  final bool runSql;
  final ValueChanged<bool> onRunSql;

  @override
  Widget build(BuildContext context) {
    final look = DemoLook.read(context);
    return KeyedSubtree(
      key: const ValueKey('tools-setting'),
      child: AppSection(
        title: toolsTitle,
        children: [
          const Lead(toolsLead),
          AppCard(
            key: const ValueKey('runsql-setting'),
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
                            runSqlName,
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
                        key: const ValueKey('runsql-switch'),
                        value: runSql,
                        onChanged: onRunSql,
                        semanticLabel: runSqlName,
                      ),
                    ],
                  ),
                ),
                const Lead(runSqlLead),
              ],
            ),
          ),
        ],
      ),
    );
  }
}
