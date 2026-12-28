// The helpers that swap the app once it has quit. A running program cannot replace itself safely,
// so each is a detached script that:
//
// 1. says it is there (`<stage>/ready`), and waits - for a bounded time - for the app to exit;
// 2. does nothing unless the app committed (`<stage>/go`);
// 3. moves the old version into the stage and the new one into its place, by renames, and puts the
//    old one back when the second rename fails;
// 4. removes the stage and starts whatever is in place: the new version, or the untouched old one
//    with a note (`<result>`) that the next launch reads and says once.
//
// Every path reaches a script as an argument or an environment variable, never as part of its
// text: spaces, quotes, non-Latin letters, `%` and `$` in a folder's name change nothing.
// `test/update_swap_test.dart` runs them.

/// Linux, run by `/bin/sh -c` with: PID ROOT STAGE INCOMING EXE RESULT VERSION.
const linuxSwapScript = r'''
pid=$1 root=$2 stage=$3 incoming=$4 exe=$5 result=$6 version=$7
previous=$stage/previous
cd / || exit 1
# The stage goes only while the app is in its place: after a failed rollback it holds the old one.
cleanup() { if [ -e "$root" ]; then rm -rf "$stage"; fi; }
mount_of() { df -P "$1" 2>/dev/null | awk 'NR==2{print $NF}'; }
: > "$stage/ready" || exit 1
ticks=0
while kill -0 "$pid" 2>/dev/null; do
  ticks=$((ticks + 1))
  if [ "$ticks" -ge "${DDA_UPDATE_TICKS:-300}" ]; then cleanup; exit 1; fi
  sleep 0.2
done
if [ ! -f "$stage/go" ]; then cleanup; exit 0; fi
relaunch() { "$exe" >/dev/null 2>&1 </dev/null & }
fail() {
  printf '%s' "$version" > "$result" 2>/dev/null
  cleanup
  relaunch
  exit 1
}
[ -d "$incoming" ] || fail
[ ! -e "$previous" ] || fail
# A rename only: across file systems "mv" would copy, and could stop half way.
[ "$(mount_of "$root")" = "$(mount_of "$stage")" ] || fail
mv "$root" "$previous" || fail
if [ -e "$root" ] || ! mv "$incoming" "$root"; then
  [ -e "$root" ] || mv "$previous" "$root"
  fail
fi
cleanup
relaunch
exit 0
''';

/// macOS, run by `/bin/sh -c` with: PID APP STAGE INCOMING TEAM IDENTIFIER RESULT VERSION CODESIGN
/// OPEN. The new app's signature is checked again here, at the moment of the swap.
const macSwapScript = r'''
pid=$1 app=$2 stage=$3 incoming=$4 team=$5 ident=$6 result=$7 version=$8 codesign=$9 open=${10}
previous=$stage/previous
cd / || exit 1
cleanup() { if [ -e "$app" ]; then rm -rf "$stage"; fi; }
mount_of() { df -P "$1" 2>/dev/null | awk 'NR==2{print $NF}'; }
: > "$stage/ready" || exit 1
ticks=0
while kill -0 "$pid" 2>/dev/null; do
  ticks=$((ticks + 1))
  if [ "$ticks" -ge "${DDA_UPDATE_TICKS:-300}" ]; then cleanup; exit 1; fi
  sleep 0.2
done
if [ ! -f "$stage/go" ]; then cleanup; exit 0; fi
relaunch() { "$open" -n "$app" >/dev/null 2>&1; }
fail() {
  printf '%s' "$version" > "$result" 2>/dev/null
  cleanup
  relaunch
  exit 1
}
verify() {
  "$codesign" --verify --deep --strict \
    "-R=anchor apple generic and certificate leaf[subject.OU] = \"$team\" and identifier \"$ident\"" \
    "$incoming" >/dev/null 2>&1 || return 1
  found=$("$codesign" -dv "$incoming" 2>&1 | sed -n 's/^TeamIdentifier=//p')
  [ "$found" = "$team" ]
}
[ -d "$incoming" ] || fail
[ ! -e "$previous" ] || fail
[ "$(mount_of "$app")" = "$(mount_of "$stage")" ] || fail
verify || fail
mv "$app" "$previous" || fail
if [ -e "$app" ] || ! mv "$incoming" "$app"; then
  [ -e "$app" ] || mv "$previous" "$app"
  fail
fi
cleanup
relaunch
exit 0
''';

/// Windows PowerShell 5.1, its paths in `DDA_UPDATE_*` environment variables. ASCII only.
/// `[IO.Directory]::Move` renames or throws: it never copies, merges or reads wildcards.
const windowsSwapScript = r'''
$ErrorActionPreference = 'Stop'
$appPid = [int]$env:DDA_UPDATE_PID
$root = $env:DDA_UPDATE_ROOT
$stage = $env:DDA_UPDATE_STAGE
$incoming = $env:DDA_UPDATE_INCOMING
$exe = $env:DDA_UPDATE_EXE
$result = $env:DDA_UPDATE_RESULT
$version = $env:DDA_UPDATE_VERSION
$wait = 60
if ($env:DDA_UPDATE_WAIT) { $wait = [int]$env:DDA_UPDATE_WAIT }
Get-ChildItem Env: | Where-Object { $_.Name -like 'DDA_UPDATE_*' } |
  ForEach-Object { [Environment]::SetEnvironmentVariable($_.Name, $null) }
[Environment]::CurrentDirectory = [IO.Path]::GetTempPath()
$previous = [IO.Path]::Combine($stage, 'previous')

function Remove-Stage {
  # After a failed rollback the stage holds the old version: it stays.
  if (-not [IO.Directory]::Exists($root)) { return }
  for ($i = 0; $i -lt 25; $i++) {
    try {
      if ([IO.Directory]::Exists($stage)) { [IO.Directory]::Delete($stage, $true) }
      return
    } catch { Start-Sleep -Milliseconds 200 }
  }
}
function Move-Folder($from, $to) {
  # A scanner may hold a file for a moment after the app has gone.
  for ($i = 0; $i -lt 50; $i++) {
    try { [IO.Directory]::Move($from, $to); return $true } catch { Start-Sleep -Milliseconds 200 }
  }
  return $false
}
function Start-App {
  $info = New-Object System.Diagnostics.ProcessStartInfo
  $info.FileName = $exe
  $info.WorkingDirectory = $root
  $info.UseShellExecute = $false
  [System.Diagnostics.Process]::Start($info) | Out-Null
}

[IO.File]::WriteAllText([IO.Path]::Combine($stage, 'ready'), '')
$app = $null
try { $app = [System.Diagnostics.Process]::GetProcessById($appPid) } catch { }
if (($null -ne $app) -and (-not $app.WaitForExit($wait * 1000))) { Remove-Stage; exit 1 }
if (-not [IO.File]::Exists([IO.Path]::Combine($stage, 'go'))) { Remove-Stage; exit 0 }
$done = $false
try {
  if (-not [IO.File]::Exists([IO.Path]::Combine($incoming, [IO.Path]::GetFileName($exe)))) {
    throw 'the new version is not there'
  }
  if ([IO.Directory]::Exists($previous)) { throw 'an earlier version is still there' }
  if (-not (Move-Folder $root $previous)) { throw 'the old version cannot be moved' }
  if (-not (Move-Folder $incoming $root)) {
    Move-Folder $previous $root | Out-Null
    throw 'the new version cannot be moved'
  }
  $done = $true
} catch {
  if ($result) { try { [IO.File]::WriteAllText($result, $version) } catch { } }
}
Remove-Stage
if ([IO.File]::Exists($exe)) { Start-App }
if ($done) { exit 0 } else { exit 1 }
''';
