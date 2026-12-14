#!/usr/bin/env python3
"""Adds the Quetta bridge tools to an AI plugin folder. Called by patch-ai-plugin.sh.

Every edit is an exact-text replacement that must match once; when the plugin's code
has changed the script stops instead of guessing, and nothing is written.
"""
import json
import shutil
import sys
from pathlib import Path

MARK = "QUETTA-BRIDGE"

EDITS = [
    (
        "scripts/engine/register.js",
        "\t\t\t\tif (AgentState.tools && AgentState.tools.length > 0)\n\t\t\t\t\trequestData.tools = AgentState.tools;\n",
        "\t\t\t\t// QUETTA-BRIDGE: tools for the other open documents; null when no bridge answers.\n"
        "\t\t\t\tlet quettaPrepared = window.QuettaBridge ? await window.QuettaBridge.prepare() : null;\n"
        "\t\t\t\tlet quettaTools = window.QuettaBridge ? window.QuettaBridge.mergeTools(AgentState.tools, quettaPrepared) : AgentState.tools;\n"
        "\n"
        "\t\t\t\tif (quettaTools && quettaTools.length > 0)\n\t\t\t\t\trequestData.tools = quettaTools;\n",
    ),
    (
        "scripts/engine/register.js",
        "\t\t\t} else {\n\t\t\t\tif (\"\" === AgentState.systemToolsPrompt)\n",
        "\n\t\t\t\t// QUETTA-BRIDGE: the list of open documents, refreshed on every message.\n"
        "\t\t\t\tif (quettaPrepared)\n\t\t\t\t\twindow.QuettaBridge.addContext(requestData.messages, quettaPrepared);\n"
        "\t\t\t} else {\n\t\t\t\tif (\"\" === AgentState.systemToolsPrompt)\n",
    ),
    (
        "scripts/engine/register.js",
        "let toolResultMessage = await window.EditorHelper.names2funcs[funcName].call(argsObj);",
        "let toolResultMessage = await (window.QuettaBridge && window.QuettaBridge.owns(funcName) /* QUETTA-BRIDGE */\n"
        "\t\t\t\t\t\t\t\t\t? window.QuettaBridge.call(funcName, argsObj)\n"
        "\t\t\t\t\t\t\t\t\t: window.EditorHelper.names2funcs[funcName].call(argsObj));",
    ),
    (
        "index.html",
        '<script type="text/javascript" src="scripts/helpers/helpers.js"></script>',
        '<script type="text/javascript" src="scripts/helpers/helpers.js"></script>\n'
        '  <script type="text/javascript" src="scripts/helpers/quettaBridge.js"></script><!-- QUETTA-BRIDGE -->',
    ),
]


def main():
    plugin = Path(sys.argv[1])
    client = Path(sys.argv[2])
    bump = len(sys.argv) > 3 and sys.argv[3] == "bump"
    texts = {}
    for name, old, new in EDITS:
        if name not in texts:
            raw = (plugin / name).read_bytes().decode("utf-8")
            texts[name] = [raw, "\r\n" in raw]
        text, crlf = texts[name]
        if crlf:
            old, new = old.replace("\n", "\r\n"), new.replace("\n", "\r\n")
        if new in text:
            continue
        if text.count(old) != 1:
            sys.exit("%s: expected exactly one place to patch, found %d:\n%r\nNothing was written." % (name, text.count(old), old))
        texts[name][0] = text.replace(old, new)
    for name, (text, _) in texts.items():
        (plugin / name).write_bytes(text.encode("utf-8"))
    shutil.copyfile(client, plugin / "scripts/helpers/quettaBridge.js")
    if bump:
        # 2026-12-09 measured: a copy in the user plugin folder replaces the one in the app
        # bundle when its version is higher (3.2.4 over 3.2.3).
        config_path = plugin / "config.json"
        raw = config_path.read_text(encoding="utf-8")
        version = json.loads(raw)["version"]
        parts = version.split(".")
        parts[-1] = str(int(parts[-1]) + 1)
        raised = ".".join(parts)
        raw = raw.replace('"version": "%s"' % version, '"version": "%s"' % raised, 1)
        if json.loads(raw)["version"] != raised:
            sys.exit("config.json: could not raise the version")
        config_path.write_text(raw, encoding="utf-8")
        print("version", version, "->", raised)
    print("patched", plugin, "(%d marks)" % sum(text.count(MARK) for text, _ in texts.values()))


if __name__ == "__main__":
    main()
