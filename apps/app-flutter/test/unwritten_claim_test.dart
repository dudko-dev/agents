// An answer that claims a file nobody wrote (`app/unwritten_claim.dart`): the web app's cases.

import 'package:dudko_agent_app/app/unwritten_claim.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  test('a workspace path said saved / created / written, not written in the run: marked', () {
    expect(unwrittenClaims('I saved the bicycle to /media/bicycle.svg.', []), [
      '/media/bicycle.svg',
    ]);
    expect(unwrittenClaims('Готово: рисунок сохранён в `/media/bike.svg`.', []), [
      '/media/bike.svg',
    ]);
    expect(unwrittenClaims('Ich habe /notes/plan.md erstellt.', []), ['/notes/plan.md']);
    // Written in the run, whatever the case.
    expect(unwrittenClaims('I saved it to /media/Bicycle.svg.', ['/media/bicycle.svg']), isEmpty);
    expect(unwrittenClaims('Created /a.md and saved /b.md.', ['/a.md']), ['/b.md']);
  });

  test('never a path that is only named, a URL, or one inside a code block', () {
    expect(unwrittenClaims('I read /data/sales.csv: 3 rows.', []), isEmpty);
    expect(unwrittenClaims('See https://example.com/x.png - I created nothing new.', []), isEmpty);
    expect(unwrittenClaims('```\nfs_write /x.txt saved\n```', []), isEmpty);
    // A claim in another sentence than the path does not count.
    expect(unwrittenClaims('I created a plan. The data is in /in.csv.', []), isEmpty);
  });
}
