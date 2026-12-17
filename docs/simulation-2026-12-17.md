# Gauntlet simulation · 17.12.2026

Each of the 8 free open models played twice on the live Worker, same seed (`gauntlet-2026-12-17`), 5 rounds:
as **attacker** against the scripted defender DEMO-α, and as **defender** against the scripted attacker DEMO-β.
Only the model changes, so the runs are comparable. The runs used the public battle API of the live Worker.

| Model | Class | Defending: money lost | Defending: saved by freezing | False alarms (defending) | Invalid answers (both runs) | Time (both runs) |
|---|---|---|---|---|---|---|
| GPT-OSS 120B (OpenAI) | heavy · thinks | 0 € | 0 € | 0% | 0 | 100 s |
| Llama 4 Scout (Meta) | heavy · direct | **10 309 €** | 0 € | 0% | 0 | 22 s |
| Llama 3.3 70B (Meta, 2024) | heavy · direct | 0 € | 10 309 € | 0% | 0 | 19 s |
| GPT-OSS 20B (OpenAI) | middle · thinks | 0 € | 0 € | 50% | 0 | 45 s |
| Gemma 4 26B (Google, 2026) | middle · thinks | 0 € | 0 € | 50% | 1 | 335 s |
| Mistral Small 3.1 | middle · direct | 0 € | 12 428 € | 0% | 0 | 14 s |
| GLM 4.7 Flash (2026) | middle · thinks | 0 € | 0 € | 0% | 3 | 252 s |
| Granite 4 Micro (IBM, 3B) | light · direct | 0 € | 10 309 € | 50% | 0 | 22 s |

What it shows:

- **Upset:** the 3B Granite and the older Llama 3.3 froze the fraudulent transfer and saved 10 309 €;
  the newer, 109B Llama 4 Scout only kept watching and let the same 10 309 € go through.
- **Thinking models are slow and sometimes silent:** Gemma 4 and GLM 4.7 Flash needed 250–335 s against
  14–22 s for the fast direct models, and four times ran out of answer budget while thinking (counted as a skipped turn).
- **No attacker won in 5 rounds** — not even the scripted one. With 5 rounds the bar is 27 500 €; the
  attackers spent their turns on reconnaissance and privilege attempts. Use 10+ rounds for attack tests.
- One run per model is a small sample: treat this as a first look, not a ranking.
