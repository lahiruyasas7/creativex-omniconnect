import { useState } from "react";
import { useApp } from "./state";
import { platforms, labels, type Platform } from "./types";
export function Accounts() {
  const a = useApp(),
    [busy, setBusy] = useState(""),
    [error, setError] = useState("");
  async function connect(platform: Platform) {
    if (a.demo) {
      a.setToast("Exit the demo and sign in to connect a real channel.");
      return;
    }
    setBusy(platform);
    setError("");
    try {
      const result = await a.action("startOAuth", { platform });
      location.assign(result.url);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy("");
    }
  }
  return (
    <main className="page">
      <div className="page-heading">
        <div>
          <h1>Connected accounts</h1>
          <p>
            Your channels, connected with their official authorization flows.
          </p>
        </div>
      </div>
      {new URLSearchParams(location.hash.split("?")[1] || "").get(
        "connected",
      ) && (
        <p className="notice">
          Authorization returned. Check your connected accounts below.
        </p>
      )}
      {error && (
        <p className="error notice" role="alert">
          {error}
        </p>
      )}
      <div className="account-grid">
        {platforms.map((platform) => (
          <section className="card account-card" key={platform}>
            <h2>{labels[platform]}</h2>
            <p>
              {platform === "youtube"
                ? "Channel comments and replies."
                : platform === "tiktok"
                  ? "Business Messaging requires TikTok approval and an eligible business account."
                  : platform === "whatsapp"
                    ? "WhatsApp Business Cloud API through Meta Business Login."
                    : "Messages and comments through Facebook Login for Business."}
            </p>
            {a.accounts
              .filter((account) => account.platform === platform)
              .map((account) => (
                <div className="connected-account" key={account.id}>
                  <strong>{account.name}</strong>
                  <span className="pill">{account.status}</span>
                  {account.error && <p className="error">{account.error}</p>}
                  <button
                    disabled={a.demo || !!busy || a.role !== "admin"}
                    onClick={async () => {
                      if (
                        !confirm(
                          "Disconnect " +
                            account.name +
                            "? Existing conversations will remain.",
                        )
                      )
                        return;
                      setBusy(account.id);
                      try {
                        await a.action("disconnectAccount", {
                          accountId: account.id,
                        });
                      } catch {
                      } finally {
                        setBusy("");
                      }
                    }}
                  >
                    Disconnect
                  </button>
                </div>
              ))}
            <button
              className="primary"
              disabled={!!busy || a.role !== "admin"}
              onClick={() => connect(platform)}
            >
              {busy === platform
                ? "Opening authorization…"
                : "Connect " + labels[platform]}
            </button>
          </section>
        ))}
      </div>
      <p className="data-footnote">
        The inbox checks for updates every 10 seconds while this tab is visible.
        Meta messages arrive through webhooks. Platform approval, permissions
        and quotas still apply.
      </p>
    </main>
  );
}
