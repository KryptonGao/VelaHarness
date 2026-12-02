import { createHash } from "node:crypto";

const namingPerspectives = [
  "how cartographers make relationships visible",
  "how translators preserve meaning across languages",
  "how conservators repair an object without erasing its history",
  "how choreographers coordinate independent movements",
  "how typographers make complex information legible",
  "how naturalists distinguish patterns in the field",
  "how architects fit structures to the people using them",
  "how instrument makers check precision",
  "how historians reconcile conflicting accounts",
  "how weavers build structure from repeating units",
  "how film editors assemble a coherent sequence",
  "how astronomers infer what they cannot observe directly",
];

export function artisticNamingPrompt(callerId: string, reservedNameCount: number): string {
  const start = createHash("sha256").update(callerId).digest().readUInt32BE(0);
  const perspective = namingPerspectives[(start + reservedNameCount) % namingPerspectives.length];
  return [
    "Artistic subagent naming is enabled: choose a real person known for work that connects to a specific method or goal of the delegated task.",
    "Draw from different disciplines, cultures and eras. When several people fit, prefer a less obvious choice rather than defaulting to a computing pioneer.",
    `One possible analogy is ${perspective}; use another field if it fits better.`,
    "Choose a different person for each agent. Set spawn_agent.name to their short English or romanized name regardless of the conversation language. Use the returned id or path for follow-ups.",
  ].join(" ");
}

export function artisticAgentName(raw: string | undefined): string {
  const name = raw?.trim().replace(/ +/g, "-");
  if (!name || name.length > 24 || !/^[A-Za-z]+(?:[-'][A-Za-z]+)*$/.test(name)) {
    throw new Error("Artistic naming requires spawn_agent.name: choose a real person whose work fits the task. Use their short English or romanized name (up to 24 characters; ASCII letters with optional spaces, hyphens or apostrophes between words).");
  }
  return name;
}
