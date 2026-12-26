import { useState } from 'react';
import App from './App';
import { AutoCoach } from './auto/AutoCoach';

/** Automatic coach first; the original step-by-step tools stay one tap away. */
export function Root() {
  const [manual, setManual] = useState(false);
  if (!manual) return <AutoCoach onManual={() => setManual(true)} />;
  return (
    <>
      <button
        type="button"
        onClick={() => setManual(false)}
        className="w-full min-h-[44px] px-4 text-left text-sm font-semibold text-[#C6F135] bg-[#0B0F17] cursor-pointer"
      >
        ← Automatic coach
      </button>
      <div lang="de">
        <App />
      </div>
    </>
  );
}
