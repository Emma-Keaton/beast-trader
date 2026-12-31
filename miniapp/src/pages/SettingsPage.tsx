import { useState } from "react";
import { useAppStore } from "../lib/store";
import { useTelegram } from "../hooks/useTelegram";
import { api } from "../lib/api";
import { Settings, Bell, Trash2, Clock } from "lucide-react";

export function SettingsPage() {
  const { settings, setSettings, user } = useAppStore();
  const { twa } = useTelegram();
  const [saving, setSaving] = useState(false);
  const [riskLevel, setRiskLevel] = useState(3);

  const chatId = user?.chat_id ?? twa?.initDataUnsafe?.user?.id?.toString();

  const handleSave = async () => {
    if (!chatId) return;
    setSaving(true);
    try {
      const next = { ...settings, risk_level: riskLevel };
      await api.setSettings(chatId, next);
      setSettings(next);
      if (twa) twa.HapticFeedback.impactOccurred("light");
    } catch (err) {
      alert("Failed to save settings");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-5">
      <div>
        <h2 className="text-xl font-display font-bold text-ink">Settings</h2>
        <p className="text-sm text-fog">Configure risk limits and preferences for this chat.</p>
      </div>

      <div className="card">
        <div className="space-y-5">
          <div>
            <h3 className="text-sm font-semibold text-ink mb-3">Risk Level</h3>
            <p className="text-xs text-fog mb-3">
              Single control that scales position size and confidence floor together.
              Higher risk = larger sizes but higher confidence required.
            </p>
            <div className="flex items-center gap-2">
              <input
                type="range"
                min="1"
                max="5"
                value={riskLevel}
                onChange={(e) => setRiskLevel(Number(e.target.value))}
                className="w-full accent-tealDeep"
              />
              <div className="flex justify-between text-[10px] text-fog mt-1">
                <span>Conservative</span>
                <span>Moderate</span>
                <span>Aggressive</span>
              </div>
            </div>
          </div>

          <div className="pt-4 border-t border-gunmetal/50">
            <h3 className="text-sm font-semibold text-ink mb-3">Notifications</h3>
            <div className="space-y-3">
              <SettingRow
                icon={<Bell size={18} />}
                label="Trade Pings"
                desc="Real-time messages on order events (filled, stopped out, blocked)"
                checked={true}
              />
              <SettingRow
                icon={<Clock size={18} />}
                label="Daily Summary"
                desc="Morning P&L, win rate, whale activity, and model edge"
                checked={true}
              />
            </div>
          </div>
        </div>
      </div>

      <button
        onClick={handleSave}
        disabled={saving}
        className="btn-primary w-full text-sm"
      >
        {saving ? "Saving…" : "Save Settings"}
      </button>

      <div className="text-xs text-fog/60 mt-4">
        Settings are stored per chat and synced to the bot backend. SQLite on disk; Supabase available for migration.
      </div>
    </div>
  );
}

function SettingRow({ icon, label, desc, checked }: { icon: React.ReactNode; label: string; desc: string; checked: boolean }) {
  return (
    <div className="flex items-center justify-between p-3 rounded-xl bg-hull border border-gunmetal">
      <div className="flex items-center gap-3">
        <div className="w-8 h-8 rounded-lg flex items-center justify-center text-fog bg-gunmetal/50">
          {icon}
        </div>
        <div>
          <div className="text-sm font-semibold text-ink">{label}</div>
          <div className="text-[10px] text-fog">{desc}</div>
        </div>
      </div>
      <div className={`w-10 h-5 rounded-full transition-colors ${checked ? "bg-tealDeep" : "bg-gunmetal"}`}>
        <div className={`w-3 h-3 rounded-full bg-white transform ${checked ? "translate-x-4" : "translate-x-1"} transition-transform`} />
      </div>
    </div>
  );
}
