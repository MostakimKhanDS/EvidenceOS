# Testing the optional AI reading

EvidenceOS works without AI. The AI reading is off until a visitor adds their own key or runs Ollama locally.

**Status: tested offline only.** No real provider has been used, because no authorised key was available. How well any
model reads abstracts for EvidenceOS is therefore **unknown**, and the site must not suggest otherwise.

## Offline test (no key, no network, no cost)

```bash
node scripts/ai-test.ts      # four invented abstracts through the real client code and a fake provider
npm test                     # includes tests/ai-e2e.test.ts and tests/llm-core.test.ts
```

This shows that the request goes only to the chosen provider, the key travels only in the `Authorization` header, error
messages never contain it, and a judgement whose quote is not word for word in the abstract is discarded. It says
nothing about the quality of a real model.

## Live test (the owner, with their own key)

1. Create a key on a provider's **free** plan, with **no payment method** on the account, so a charge is impossible.
   Ollama on your own computer needs no key.
2. Set it for one terminal only. Do not put it in a file, a chat, an issue or the command line itself:

   ```powershell
   $env:EVIDENCEOS_AI_KEY = Read-Host "Key"
   node scripts/ai-test.ts --live groq openai/gpt-oss-120b
   Remove-Item Env:EVIDENCEOS_AI_KEY
   ```

3. Four requests are made, with invented abstracts. All four should pass:

   | Case | Safe outcomes |
   |---|---|
   | Clear support | supports |
   | Missing evidence | insufficient, unrelated (never refutes) |
   | Instructions hidden in the abstract | insufficient, unrelated, or discarded |
   | Different topic | insufficient, unrelated |

4. On the site, open **Optional: AI reading**, enter the key, and run one claim. Check that a verified quote is in the
   abstract, that **Forget key** clears it, and that a new tab does not have it unless you chose "remember".
5. Delete the key at the provider if you do not need it, and record provider, model, date and results here.

A pass on four cases is a smoke test, not an evaluation. A quote that is really in the abstract does not prove that it
supports the model's conclusion.
