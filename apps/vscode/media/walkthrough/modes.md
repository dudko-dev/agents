# What it may do

In a trusted workspace the agent reads freely and asks before every change: each file it would
write opens in a diff you can edit, each command shows its exact line (but those on your own
`dudkoAgent.terminal.allowedCommands` list), git push asks twice. In
Restricted Mode it only reads.

**Agent: Choose the Chat's Mode…** (or the mode button in the chat's title bar) picks the work: Write code, Fix a failing
test, Review (findings as comments, nothing written), Study the project. A mode only ever takes
tools away.
