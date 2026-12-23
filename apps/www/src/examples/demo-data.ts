// Fake data for the example demos. Not part of the library.
import type { MessageViewerMessage } from "./message-viewer";

/** Mail received per day over the last 14 days. */
export const received14 = [
  812, 940, 880, 1020, 760, 410, 380, 905, 1100, 1042, 988, 1210, 1150, 1284,
];

export type MailMessage = MessageViewerMessage & { id: string; unread: boolean; at: string };

const rawOf = (m: Omit<MessageViewerMessage, "raw">) =>
  [
    `Return-Path: <${m.from.replace(/^.*<|>$/g, "")}>`,
    `Received: from mail.${m.from.split("@")[1]?.replace(">", "")} by mx.haku.example; ${m.date}`,
    `Authentication-Results: mx.haku.example; spf=${m.auth?.spf ?? "none"}; dkim=${m.auth?.dkim ?? "none"}; dmarc=${m.auth?.dmarc ?? "none"}`,
    `From: ${m.from}`,
    `To: ${m.to.join(", ")}`,
    ...(m.cc?.length ? [`Cc: ${m.cc.join(", ")}`] : []),
    `Date: ${m.date}`,
    `Message-ID: ${m.messageId}`,
    `Subject: ${m.subject}`,
    "MIME-Version: 1.0",
    'Content-Type: text/plain; charset="utf-8"',
    "",
    m.text,
  ].join("\n");

const mailBase: (Omit<MessageViewerMessage, "raw"> & {
  id: string;
  unread: boolean;
  at: string;
})[] = [
  {
    id: "m1",
    unread: true,
    at: "12:04",
    subject: "Invoice for March",
    from: "Ada Lovelace <ada@northwind.io>",
    to: ["hello@example.com"],
    cc: ["billing@example.com"],
    date: "9 Dec 2026, 12:04",
    messageId: "<20261209120401.7f3a@northwind.io>",
    auth: { spf: "pass", dkim: "pass", dmarc: "pass" },
    text: "Hi,\n\nThe invoice for March is attached. Payment is due in 14 days.\n\nThanks,\nAda",
    html: '<h3>Invoice for March</h3><p>Hi,</p><p>The invoice for March is attached. Payment is due in <b>14 days</b>.</p><p><a href="https://northwind.io/pay">Pay online</a></p><img src="https://tracker.example/pixel.gif" width="1" height="1"><script>document.title = "pwned"</script>',
    attachments: [
      { name: "invoice-2026-03.pdf", type: "application/pdf", size: "84 KB" },
      { name: "terms.txt", type: "text/plain", size: "2 KB" },
    ],
  },
  {
    id: "m2",
    unread: true,
    at: "11:41",
    subject: "Re: DNS records",
    from: "bruno@example.org",
    to: ["hello@example.com"],
    date: "9 Dec 2026, 11:41",
    messageId: "<CAF3b1n0@example.org>",
    auth: { spf: "pass", dkim: "fail", dmarc: "fail" },
    text: "I added the records you asked for. The DKIM selector is haku1.\n\nCan you check it from your side?",
  },
  {
    id: "m3",
    unread: false,
    at: "09:12",
    subject: "Welcome aboard",
    from: "chloe@studio.example",
    to: ["support@mail.studio"],
    date: "9 Dec 2026, 09:12",
    messageId: "<welcome-4821@studio.example>",
    auth: { spf: "softfail", dkim: "pass", dmarc: "neutral" },
    text: "Welcome aboard. Your mailbox is ready and the first sync is running.",
    html: "<p>Welcome aboard.</p><p>Your mailbox is ready and the first sync is running.</p>",
  },
  {
    id: "m4",
    unread: false,
    at: "Tue",
    subject: "Your report is ready",
    from: "reports@acme.dev",
    to: ["billing@example.com"],
    date: "8 Dec 2026, 18:30",
    messageId: "<report-991@acme.dev>",
    text: "The weekly delivery report is ready. Open the console to read it.",
  },
];

export const mail: MailMessage[] = mailBase.map((m) => ({ ...m, raw: rawOf(m) }));
