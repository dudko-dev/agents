// The SQL tools over SQLite, one in-memory database per run.
//
//   dart run example/example.dart                       # the tools called directly, no model
//   ANTHROPIC_API_KEY=... dart run example/example.dart "Which region sold the most?"
//
// The first `dart run` compiles SQLite with the machine's C compiler (the package's build hook).

import 'dart:io';

import 'package:dudko_agent/dudko_agent.dart';
import 'package:dudko_agent_sqlite/dudko_agent_sqlite.dart';

const _csv = 'region,amount\nnorth,10\nsouth,7\nnorth,5\neast,12\n';

Future<void> main(List<String> args) async {
  // A workspace with one file: `sql_load_file` loads it into a table.
  final files = VirtualFileSystem();
  await files.write('/attachments/sales.csv', _csv);
  final sql = createSqlTools(worker: sqliteIsolateWorker(), files: files);

  try {
    final key = Platform.environment['ANTHROPIC_API_KEY'];
    if (key == null || key.isEmpty) {
      // The tools alone, as the agent would call them.
      final options = ToolCallOptions(toolCallId: 'example');
      await sql.tools[sqlLoadFileTool]!.execute!({
        'path': '/attachments/sales.csv',
        'table': 'sales',
      }, options);
      final rows = await sql.tools[runSqlTool]!.execute!({
        'sql': 'SELECT region, sum(amount) AS total FROM sales GROUP BY region ORDER BY total DESC',
      }, options);
      stdout.writeln(rows);
      return;
    }

    // The agent: the model loads the file and queries it.
    final agent = await createAgent(
      AgentConfig(
        model: const ProviderModelSpec(
          providerType: 'anthropic',
          model: 'claude-haiku-4-5',
          credentialRef: 'anthropic',
        ),
        credentials: MapCredentialStore({'anthropic': key}),
        tools: {...sql.tools},
      ),
    );
    final result = await agent.run(
      args.isEmpty ? 'Which region sold the most in /attachments/sales.csv?' : args.join(' '),
    );
    stdout.writeln(result.finalText);
  } finally {
    // A run's database lasts for that run: end them all when the agent is done.
    sql.closeAll();
  }
}
