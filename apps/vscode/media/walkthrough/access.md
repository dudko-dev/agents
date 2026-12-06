# What it may do

In a trusted workspace the agent reads freely and asks before every change: each file it would
write opens in a diff you can edit, each command shows its exact line (but those on your own
`dudkoAgent.terminal.allowedCommands` list), git push asks twice. In
Restricted Mode it only reads. The approval mode (`dudkoAgent.approval.mode`, or its button in the
chat) can make it read only everywhere.

Ask it anything: write code, fix a failing test (it runs the test, reads the failure, makes the
smallest fix and runs it again), or explain how the project is built.

**`/review`** in the message box, or **Agent: Review Changes**, reviews the branch's changes (or the
staged ones, or what you name after `/review`) for that one message: each finding is a comment at
its line, then a summary. A review never writes or runs anything.
