import React from "react";

type FindState = { query: string; replace: string; mode: "find" | "replace" };

/**
 * The Excel-style Find / Find-&-Replace bar shown above the grid when a find
 * session is open. Pure presentational — the session state lives in the
 * range-editing hook and is threaded in; `matchCount` is `matches.length`.
 */
export function GridFindBar({
  find,
  setFind,
  findIndex,
  setFindIndex,
  matchCount,
  goToMatch,
  doReplaceOne,
  doReplaceAll,
}: {
  find: FindState;
  setFind: React.Dispatch<React.SetStateAction<FindState | null>>;
  findIndex: number;
  setFindIndex: React.Dispatch<React.SetStateAction<number>>;
  matchCount: number;
  goToMatch: (i: number) => void;
  doReplaceOne: () => void;
  doReplaceAll: () => void;
}) {
  return (
    <div className="mb-1 flex flex-wrap items-center gap-2 rounded-md border border-slate-200 bg-slate-50 px-2 py-1.5 text-xs">
      <input
        autoFocus
        value={find.query}
        onChange={(e) => {
          setFind({ ...find, query: e.target.value });
          setFindIndex(0);
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            goToMatch(e.shiftKey ? findIndex - 1 : findIndex + 1);
          } else if (e.key === "Escape") {
            e.preventDefault();
            setFind(null);
          }
        }}
        placeholder="Find in sheet…"
        className="w-40 rounded border border-slate-300 px-2 py-1 focus:border-blue-400 focus:outline-none"
      />
      <span className="text-slate-500">
        {find.query === ""
          ? ""
          : matchCount === 0
            ? "No matches"
            : `${Math.min(findIndex + 1, matchCount)} of ${matchCount}`}
      </span>
      <button
        type="button"
        onClick={() => goToMatch(findIndex - 1)}
        aria-label="Previous match"
        className="rounded border border-slate-300 px-2 py-0.5 hover:bg-slate-100"
      >
        ↑
      </button>
      <button
        type="button"
        onClick={() => goToMatch(findIndex + 1)}
        aria-label="Next match"
        className="rounded border border-slate-300 px-2 py-0.5 hover:bg-slate-100"
      >
        ↓
      </button>
      {find.mode === "replace" && (
        <>
          <input
            value={find.replace}
            onChange={(e) => setFind({ ...find, replace: e.target.value })}
            placeholder="Replace with…"
            className="w-40 rounded border border-slate-300 px-2 py-1 focus:border-blue-400 focus:outline-none"
          />
          <button
            type="button"
            onClick={doReplaceOne}
            disabled={matchCount === 0}
            className="rounded border border-slate-300 px-2 py-0.5 hover:bg-slate-100 disabled:opacity-50"
          >
            Replace
          </button>
          <button
            type="button"
            onClick={doReplaceAll}
            disabled={matchCount === 0}
            className="rounded border border-slate-300 px-2 py-0.5 hover:bg-slate-100 disabled:opacity-50"
          >
            Replace all
          </button>
        </>
      )}
      <button
        type="button"
        onClick={() => setFind(null)}
        aria-label="Close find"
        className="ml-auto rounded border border-slate-300 px-2 py-0.5 hover:bg-slate-100"
      >
        ✕
      </button>
    </div>
  );
}
