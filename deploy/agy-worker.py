"""Socket-activated stdio launcher. Runs as the dedicated ytyan-agy user."""
import hashlib
import json
import os
from pathlib import Path
import sys
import tempfile

# The client waits for the workspace line before sending any ACP data.
header = json.loads(sys.stdin.buffer.readline())
prompt = header["prompt"]
session = header["session"]
if type(session) is not int or session < 0 or not isinstance(prompt, str):
    raise ValueError("invalid bootstrap")
os.umask(0o077)
digest = hashlib.sha256(prompt.encode()).hexdigest()
workspace = Path("/var/lib/ytyan-agy/workspaces") / f"{session}-{digest}"
agent_dir = workspace / ".agents/agents"
agent_dir.mkdir(parents=True, exist_ok=True)
with tempfile.NamedTemporaryFile(mode="w", dir=agent_dir, delete=False) as out:
    out.write("""---
name: telegram-chat
description: Answer Telegram conversations
mainAgent: true
subagent: false
tools: [send_message]
skills: []
inheritMcp: false
inheritCustomizations: false
commandExecutionPolicy: "off"
---
""")
    out.write(prompt)
os.replace(out.name, agent_dir / "telegram-chat.md")
os.chdir(workspace)
print(workspace, flush=True)
os.execl("/usr/local/bin/agy", "agy", "acp", "--agent", "telegram-chat",
         "--sandbox", "--disable-telemetry")
