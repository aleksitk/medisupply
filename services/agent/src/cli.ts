/**
 * Terminal runner for the agent (the React chat comes later).
 *   npm run agent -- "შემდეგი თვისთვის სტერილური ხელთათმანი და ხალათი შეუკვეთე"
 * Requires: policy service running (npm run policy) and GEMINI_API_KEY in .env
 */
import "dotenv/config";
import { ProcurementAgent } from "./agent.ts";

const request =
  process.argv.slice(2).join(" ").trim() ||
  "შემდეგ თვეს 120 ოპერაცია გვაქვს დაგეგმილი. შეამოწმე მარაგი და შეუკვეთე სტერილური ხელთათმანი და ვენური კათეტერი.";

const short = (v: unknown) => {
  const s = JSON.stringify(v);
  return s.length > 400 ? `${s.slice(0, 400)}…` : s;
};

const agent = new ProcurementAgent();
console.log(`\n👩‍⚕️ მედდა: ${request}\n`);
try {
  await agent.ask(request, (e) => {
    if (e.type === "tool_call") console.log(`🔧 ${e.name} ${short(e.args)}`);
    if (e.type === "tool_result") console.log(`   ↳ ${short(e.result)}`);
    if (e.type === "message") console.log(`\n🤖 აგენტი: ${e.text}\n`);
  });
} catch (err) {
  const message = err instanceof Error ? err.message : String(err);
  console.error(`\n❌ აგენტი გაჩერდა: ${message}\n   (Gemini-ს დროებითი გადატვირთვისას სცადე ცოტა ხანში ან შეცვალე GEMINI_MODEL .env-ში)`);
  process.exitCode = 1;
} finally {
  await agent.close();
}
