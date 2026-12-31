import { useState } from "react";
import { Link } from "react-router-dom";
import { resetDeviceId } from "../../lib/device";
import { inTelegram } from "../../lib/api";
import { FEATURES } from "../../lib/features";
import { useAppState } from "../../lib/state";
import { TOPICS, type Topic } from "../../components/Guide";
import { FeatureText, PageHead } from "../../components/Section";
import { Card, ConfirmModal } from "../../components/ui";

const summary = "flex min-h-12 cursor-pointer items-center px-4 text-sm font-semibold";
const body = "space-y-3 px-4 pb-4 text-sm leading-relaxed text-slate-600 dark:text-slate-300";

export default function HelpPage() {
  const { setTouring } = useAppState();
  const [resetting, setResetting] = useState(false);
  return (
    <div className="animate-fade-up max-w-3xl space-y-6">
      <PageHead back={{ to: "/account", label: "Account" }} title="Help" />
      <Card className="flex flex-wrap items-center justify-between gap-3 p-5">
        <div>
          <h2 className="font-display font-bold">Take the tour</h2>
          <p className="muted-caption">Three minutes, every page. You can repeat it whenever you like.</p>
        </div>
        <button type="button" className="btn-primary" onClick={() => setTouring(true)}>Start the tour</button>
      </Card>
      <section>
        <h2 className="mb-2 font-display text-lg font-bold">What each page does</h2>
        <Card className="divide-y divide-slate-200 dark:divide-slate-800">
          {FEATURES.map((f) => (
            <details key={f.id}>
              <summary className={summary}>{f.title}</summary>
              <div className={body}><FeatureText id={f.id} /><Link to={f.path} className="inline-flex min-h-10 items-center font-semibold text-brand-700 underline dark:text-brand-300">Open this page</Link></div>
            </details>
          ))}
        </Card>
      </section>
      <section>
        <h2 className="mb-2 font-display text-lg font-bold">Money and safety</h2>
        <Card className="divide-y divide-slate-200 dark:divide-slate-800">
          {(Object.keys(TOPICS) as Topic[]).map((t) => (
            <details key={t}>
              <summary className={summary}>{TOPICS[t].title}</summary>
              <div className={body}>{TOPICS[t].body}</div>
            </details>
          ))}
        </Card>
      </section>
      {!inTelegram && <button type="button" className="min-h-10 text-sm text-slate-500 underline dark:text-slate-400" onClick={() => setResetting(true)}>Start over as a new user in this browser</button>}
      <ConfirmModal
        open={resetting}
        title="Start over in this browser?"
        body={<p>You lose access to your coins list, practice results, connected exchanges and settings here. There is no way to get back in. If you have open trades with real money, close them first.</p>}
        confirmLabel="Start over"
        destructive
        onCancel={() => setResetting(false)}
        onConfirm={() => { resetDeviceId(); localStorage.removeItem("beast_jwt"); location.assign("/"); }}
      />
    </div>
  );
}
