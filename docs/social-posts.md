# Social Posts (TH/EN) for ctx-burn

Copy, tweak one line, and post.

## X (Thai)

เวิร์กโฟลว์ AI coding ของผมโดนกิน context ตั้งแต่ก่อน prompt แรกโดยไม่รู้ตัว

ลองเช็กด้วย ctx-burn แล้วเห็น turn-0 token tax ชัดมาก

```bash
npx ctx-burn --probe
```

ถ้าใช้ Cursor / Claude / Copilot / Gemini แนะนำให้รันสักครั้ง

Repo: https://github.com/fournarin/ctx-burn

## X (English)

My AI coding setup was burning context before prompt #1.

I used ctx-burn to audit turn-0 token tax from rules + MCP schemas.

```bash
npx ctx-burn --probe
```

If you use Cursor / Claude / Copilot / Gemini, run this once.

Repo: https://github.com/fournarin/ctx-burn

## LinkedIn (Thai)

ส่วนใหญ่เราโฟกัส prompt แต่ลืมว่า session โดนหัก token ตั้งแต่ turn-0 จาก rules และ MCP schemas

ผมใช้ ctx-burn วัดจุดนี้ได้เร็วมาก และต่อ budget ใน CI ได้เลย

```bash
npx ctx-burn --probe
npx ctx-burn --no-global --budget 20k
```

ใครทำงานกับ AI coding agent ลองเช็ก setup ตัวเองได้ที่:
https://github.com/fournarin/ctx-burn

## LinkedIn (English)

Many teams optimize prompts but ignore turn-0 context overhead from rule files and MCP schemas.

ctx-burn gives a fast audit and a CI budget gate.

```bash
npx ctx-burn --probe
npx ctx-burn --no-global --budget 20k
```

Useful for teams using Cursor, Claude Code, Copilot, Windsurf, or Gemini CLI.

Repo: https://github.com/fournarin/ctx-burn

## Reddit (English)

Title:
I built a CLI to audit turn-0 context tax in AI coding workflows

Body:
I noticed long coding sessions getting slower and less reliable, then realized a lot of tokens were consumed before prompt #1 by rules and MCP schemas.

I made a small CLI called ctx-burn to measure this quickly:

```bash
npx ctx-burn --probe
```

It also supports CI budgets:

```bash
npx ctx-burn --no-global --budget 20k
```

Would love feedback or benchmark reports from real setups:
https://github.com/fournarin/ctx-burn

## Reply Snippets (for comments)

- Thanks for trying it. If you have before/after numbers, please post a benchmark report in the repo.
- Great point. I can add support for that workflow; open an issue with your config shape.
- If this helped, a star helps other builders discover the tool.
