// PROTOTYPE (#273): five-line terminal drawings
import { useEffect, useRef, useState } from "react";
function draw(name: string, t: number) {
  const x = [0, 1, 2, 1][t % 4]!;
  const line = (n: number) => "-".repeat(n) + "[=]" + "-".repeat(6 - n);
  switch (name) {
    case "Mail accounts":
      return [
        "+-------+",
        "|\\     /|",
        "| \\   / |",
        "|  " + ["\\_/", " v ", " . "][x] + "  |",
        "+-------+",
      ];
    case "Domains":
      return [
        "  .---.  ",
        " / " + " ".repeat(x) + "|" + " ".repeat(2 - x) + " \\",
        "(---+---)",
        " \\ " + " ".repeat(x) + "|" + " ".repeat(2 - x) + " /",
        "  '---'  ",
      ];
    case "Sending":
      return [
        "       /|",
        "    .-' |",
        "-".repeat(2 + x) + " ".repeat(2 - x) + ">  /",
        "    '-./",
        "      /",
      ];
    case "Metrics":
      return [4, 3, 2, 1, 0].map((y) =>
        [2 + x, 4 - x, 2, 5 - x, 3 + x].map((h) => (h > y ? "#" : " ")).join(" "),
      );
    case "Logs":
      return Array.from({ length: 5 }, (_, i) => "> " + "=".repeat([6, 4, 7, 3, 5][(i + t) % 5]!));
    case "API keys":
      return [" .-.", "/ " + ["o", ".", " "][x] + " \\____", "|   ____|", "\\  /  | |", " '-'"];
    case "Webhooks":
      return ["   (o)", "   / \\", "  /   \\", " (o)" + ["-", "=", "+"][x] + "(o)", "  '---'"];
    case "Users":
      return [
        "  _   _ ",
        " (" + (x === 2 ? "-" : "o") + ") (o)",
        "  '   ' ",
        " /-\\ /-\\",
        "/   V   \\",
      ];
    case "Settings":
      return [line(1 + x), "", line(5 - x), "", line(2 + x)];
    default:
      return [
        "+-------+",
        "| " + ["*..", ".*.", "..*"][x] + " = |",
        "+-------+",
        "| ... = |",
        "+-------+",
      ];
  }
}
export function Mark({ name }: { name: string }) {
  const ref = useRef<HTMLSpanElement>(null);
  const [step, set] = useState(0);
  useEffect(() => {
    const media = matchMedia("(prefers-reduced-motion: reduce)");
    let timer: number | undefined;
    let visible = false;
    function sync() {
      window.clearInterval(timer);
      if (media.matches) set(0);
      else if (visible) timer = window.setInterval(() => set((n) => (n + 1) % 20), 950);
    }
    const observer = new IntersectionObserver((entries) => {
      visible = !!entries[0]?.isIntersecting;
      sync();
    });
    observer.observe(ref.current!);
    media.addEventListener("change", sync);
    return () => {
      observer.disconnect();
      media.removeEventListener("change", sync);
      window.clearInterval(timer);
    };
  }, []);
  return (
    <span
      ref={ref}
      aria-hidden="true"
      className="shrink-0 whitespace-pre font-mono font-medium normal-case tracking-normal"
      style={{ fontSize: 8, lineHeight: "7px", width: "9ch", color: "currentColor" }}
    >
      {draw(name, step).join("\n")}
    </span>
  );
}
