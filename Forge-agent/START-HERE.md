# Start here (2 minutes)

## What's in this folder
```
forge/
├── START-HERE.md        ← you are here
├── README.md            ← full explanation of all 13 agents
├── CLAUDE.md            ← your house rules (preferred stack etc.) — edit freely
├── input/
│   └── spec.md          ← SAMPLE input. Replace with your own MD file or database
└── .claude/             ← HIDDEN folder: this is where the agents live
    ├── agents/          ← 13 agent files
    └── commands/
        └── forge.md     ← the /forge command
```

**Can't see `.claude`?** It's hidden because the name starts with a dot.
- Mac Finder: press `Cmd + Shift + .`
- Windows Explorer: View → Show → Hidden items
- VS Code / terminal: it shows up normally (`ls -a`)

## Run it
1. Open a terminal **inside this `forge` folder** (or copy `.claude/` + `CLAUDE.md` into your own project folder).
2. Start Claude Code:
   ```bash
   claude
   ```
3. Check the agents loaded — type `/agents`. You should see all 13 (context-cartographer, ambiguity-hunter, …, truth-verifier).
4. Run the pipeline on the sample:
   ```
   /forge input/spec.md
   ```
   Or on your own input:
   ```
   /forge input/my-idea.md
   /forge input/shop.sqlite
   /forge input/            ← whole folder of mixed files
   ```

## What happens next
- Claude asks you clarifying questions (pick the Recommended option, or say "use your recommendations").
- It shows you the blueprint to approve, then the designs.
- Then it builds `apps/web` + `apps/api`, tests everything, and writes reports to `.forge/reports/`.

The `.forge/` folder (also hidden) is created automatically as the agents work. It holds all their handoff files.
