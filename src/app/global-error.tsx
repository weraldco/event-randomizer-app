"use client";

/**
 * Last resort when even the page layout fails. It replaces the whole document,
 * so it has no translations or styles of its own: both languages, plain text.
 */
export default function GlobalError({ retry }: { error: unknown; retry: () => void }) {
  return (
    <html lang="en">
      <body style={{ fontFamily: "system-ui, sans-serif", display: "grid", placeItems: "center", minHeight: "100vh", margin: 0, padding: 16 }}>
        <main style={{ maxWidth: 420, textAlign: "center" }}>
          <h1 style={{ fontSize: 22 }}>Something went wrong / Nagkaproblema</h1>
          <p style={{ color: "#555" }}>
            Please try again. / Pakisubukan ulit.
          </p>
          <button
            type="button"
            onClick={() => retry()}
            style={{ padding: "10px 18px", fontSize: 16, borderRadius: 8, border: "1px solid #111", background: "#111", color: "#fff", minHeight: 44 }}
          >
            Try again / Subukan ulit
          </button>
        </main>
      </body>
    </html>
  );
}
