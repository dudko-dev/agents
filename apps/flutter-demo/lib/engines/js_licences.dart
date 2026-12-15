// The JavaScript engine's notices in the app's licences (`LicenseRegistry`). QuickJS is MIT: its
// notice ships with the app. Off the web it is quickjs-ng (packages/agent-dart-quickjs/
// third_party/quickjs-ng/LICENSE, below); on the web quickjs-emscripten (MIT, with QuickJS inside):
// its LICENSE is served next to the worker (web/sandbox/, tool/sandbox_worker.mjs) and read from
// there.
import 'package:flutter/foundation.dart';
import 'package:http/http.dart' as http;

/// quickjs-ng's LICENSE, as it ships in dudko_agent_quickjs.
const quickJsNotice =
    'The MIT License (MIT)\n'
    '\n'
    'Copyright (c) 2017-2026 Fabrice Bellard\n'
    'Copyright (c) 2017-2024 Charlie Gordon\n'
    'Copyright (c) 2023-2026 Ben Noordhuis\n'
    'Copyright (c) 2023-2026 Saúl Ibarra Corretgé\n'
    '\n'
    'Permission is hereby granted, free of charge, to any person obtaining a copy\n'
    'of this software and associated documentation files (the "Software"), to deal\n'
    'in the Software without restriction, including without limitation the rights\n'
    'to use, copy, modify, merge, publish, distribute, sublicense, and/or sell\n'
    'copies of the Software, and to permit persons to whom the Software is\n'
    'furnished to do so, subject to the following conditions:\n'
    '\n'
    'The above copyright notice and this permission notice shall be included in\n'
    'all copies or substantial portions of the Software.\n'
    '\n'
    'THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR\n'
    'IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,\n'
    'FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL\n'
    'THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER\n'
    'LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,\n'
    'OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN\n'
    'THE SOFTWARE.';

/// The Unicode Character Database's notice: quickjs-ng's `libunicode-table.h` is generated from it.
const unicodeNotice =
    'UNICODE LICENSE V3\n'
    '\n'
    'COPYRIGHT AND PERMISSION NOTICE\n'
    '\n'
    'Copyright © 1991-2026 Unicode, Inc.\n'
    '\n'
    'NOTICE TO USER: Carefully read the following legal agreement. BY\n'
    'DOWNLOADING, INSTALLING, COPYING OR OTHERWISE USING DATA FILES, AND/OR\n'
    'SOFTWARE, YOU UNEQUIVOCALLY ACCEPT, AND AGREE TO BE BOUND BY, ALL OF THE\n'
    'TERMS AND CONDITIONS OF THIS AGREEMENT. IF YOU DO NOT AGREE, DO NOT\n'
    'DOWNLOAD, INSTALL, COPY, DISTRIBUTE OR USE THE DATA FILES OR SOFTWARE.\n'
    '\n'
    'Permission is hereby granted, free of charge, to any person obtaining a\n'
    'copy of data files and any associated documentation (the "Data Files") or\n'
    'software and any associated documentation (the "Software") to deal in the\n'
    'Data Files or Software without restriction, including without limitation\n'
    'the rights to use, copy, modify, merge, publish, distribute, and/or sell\n'
    'copies of the Data Files or Software, and to permit persons to whom the\n'
    'Data Files or Software are furnished to do so, provided that either (a)\n'
    'this copyright and permission notice appear with all copies of the Data\n'
    'Files or Software, or (b) this copyright and permission notice appear in\n'
    'associated Documentation.\n'
    '\n'
    'THE DATA FILES AND SOFTWARE ARE PROVIDED "AS IS", WITHOUT WARRANTY OF ANY\n'
    'KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF\n'
    'MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT OF\n'
    'THIRD PARTY RIGHTS.\n'
    '\n'
    'IN NO EVENT SHALL THE COPYRIGHT HOLDER OR HOLDERS INCLUDED IN THIS NOTICE\n'
    'BE LIABLE FOR ANY CLAIM, OR ANY SPECIAL INDIRECT OR CONSEQUENTIAL DAMAGES,\n'
    'OR ANY DAMAGES WHATSOEVER RESULTING FROM LOSS OF USE, DATA OR PROFITS,\n'
    'WHETHER IN AN ACTION OF CONTRACT, NEGLIGENCE OR OTHER TORTIOUS ACTION,\n'
    'ARISING OUT OF OR IN CONNECTION WITH THE USE OR PERFORMANCE OF THE DATA\n'
    'FILES OR SOFTWARE.\n'
    '\n'
    'Except as contained in this notice, the name of a copyright holder shall\n'
    'not be used in advertising or otherwise to promote the sale, use or other\n'
    'dealings in these Data Files or Software without prior written\n'
    'authorization of the copyright holder.';

var _registered = false;

/// Adds QuickJS's notice (and, on the web, quickjs-emscripten's licence) to the app's licences,
/// once.
void registerJsLicences({String? wasmLicenceUrl}) {
  if (_registered) return;
  _registered = true;
  LicenseRegistry.addLicense(() async* {
    final url = wasmLicenceUrl;
    if (url == null) {
      yield const LicenseEntryWithLineBreaks(['QuickJS (quickjs-ng)'], quickJsNotice);
      yield const LicenseEntryWithLineBreaks(['QuickJS (quickjs-ng)'], unicodeNotice);
      return;
    }
    var text = 'The MIT License: $url';
    try {
      final r = await http.get(Uri.base.resolve(url));
      if (r.statusCode == 200 && r.body.length < 100000) text = r.body;
    } catch (_) {}
    yield LicenseEntryWithLineBreaks(['quickjs-emscripten', 'QuickJS'], text);
  });
}
