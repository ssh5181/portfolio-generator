"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  TEMPLATES,
  STRATEGY_KEYS,
  fillPortfolio,
  type AttachmentKey,
  type StrategyKey,
  type TemplateId,
  type ReflectionKey,
} from "../lib/templates";
import {
  emptyAttachments,
  emptyForm,
  loadAttachments,
  loadDraft,
  saveAttachments,
  saveDraft,
  clearDraft,
  type Attachments,
  type FormData,
} from "../lib/form/state";
import { draft, polish } from "../lib/ai/client";
import { EXAMPLES } from "../lib/examples";
import type { PolishKind, PolishRequest } from "../lib/ai/prompts";
import { ACCEPT, convertFiles } from "../lib/files/convert";

type AiCtx = PolishRequest["context"];

const STRATEGY_GROUPS: { area: string; keys: StrategyKey[] }[] = [
  { area: "수업 운영", keys: ["orientation", "teamwork", "motivation"] },
  { area: "수업 방법", keys: ["contentDelivery", "performance", "media"] },
  { area: "수업 정리", keys: ["activityEval", "achievementEval", "transfer"] },
];

const ROLE_OPTIONS = ["문제제공", "평가/심사/피드백/자문/멘토링", "수업/특강", "현장견학안내", "기타"];

/** "2026-03-02" -> "2026. 3. 2." */
function fmtDate(iso: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  return m ? `${m[1]}. ${+m[2]}. ${+m[3]}.` : iso;
}

function toggle<T>(list: T[], v: T): T[] {
  return list.includes(v) ? list.filter((x) => x !== v) : [...list, v];
}

export default function PortfolioForm() {
  const [templateId, setTemplateId] = useState<TemplateId>("PBL");
  const [step, setStep] = useState(0);
  const [data, setData] = useState<FormData>(emptyForm);
  const [files, setFiles] = useState<Attachments>(emptyAttachments);
  const [loaded, setLoaded] = useState(false);
  const [savedAt, setSavedAt] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const cfg = TEMPLATES[templateId];
  const aiCtx: AiCtx = {
    templateTitle: cfg.title,
    courseName: data.courseName,
    department: data.department,
    purpose: data.purpose,
  };
  const ex = EXAMPLES[templateId];
  const [draftBusy, setDraftBusy] = useState(false);
  const [draftMsg, setDraftMsg] = useState<string | null>(null);
  const [draftError, setDraftError] = useState<string | null>(null);
  const [draftUndo, setDraftUndo] = useState<FormData | null>(null);
  const runDraft = async () => {
    setDraftBusy(true);
    setDraftError(null);
    setDraftMsg(null);
    try {
      const empty = (v?: string) => !v || !v.trim();
      const want: string[] = [];
      if (empty(data.purpose)) want.push("purpose");
      if (STRATEGY_KEYS.some((k) => empty(data.strategies[k]))) want.push("strategies");
      if (empty(data.intro.title) || empty(data.intro.source)) want.push("intro");
      if (data.weeks.some((w) => empty(w.professor) || empty(w.student))) want.push("weeks");
      if (Object.keys(cfg.reflectionLabels).some((k) => empty(data.reflection[k as ReflectionKey]))) want.push("reflection");
      if (cfg.industry && empty(data.industry.details)) want.push("industryDetails");
      if (!want.length) {
        setDraftMsg("비어 있는 서술 칸이 없어요.");
        return;
      }
      const { draft: d } = await draft({
        templateId,
        courseName: data.courseName,
        department: data.department,
        overview: data.overview ?? "",
        purpose: data.purpose,
        weekCount: data.weeks.length,
        want,
      });
      let n = 0;
      const pick = (cur: string | undefined, next: unknown) => {
        if (!empty(cur) || typeof next !== "string" || !next.trim()) return cur ?? "";
        n++;
        return next.trim();
      };
      const next: FormData = {
        ...data,
        purpose: pick(data.purpose, d.purpose),
        strategies: Object.fromEntries(STRATEGY_KEYS.map((k) => [k, pick(data.strategies[k], d.strategies?.[k])])),
        intro: { ...data.intro, title: pick(data.intro.title, d.intro?.title), source: pick(data.intro.source, d.intro?.source) },
        weeks: data.weeks.map((w, i) => ({
          professor: pick(w.professor, d.weeks?.[i]?.professor),
          student: pick(w.student, d.weeks?.[i]?.student),
        })),
        reflection: Object.fromEntries(
          Object.keys(cfg.reflectionLabels).map((k) => [k, pick(data.reflection[k as ReflectionKey], d.reflection?.[k])]),
        ),
        industry: { ...data.industry, details: cfg.industry ? pick(data.industry.details, d.industryDetails) : data.industry.details },
      };
      setDraftUndo(data);
      setData(next);
      setDraftMsg(`빈 칸 ${n}곳에 초안을 채웠어요. 단계별로 확인하며 고쳐 주세요.`);
    } catch (e) {
      setDraftError(e instanceof Error ? e.message : String(e));
    } finally {
      setDraftBusy(false);
    }
  };
  const [weeksBusy, setWeeksBusy] = useState(false);
  const [weeksUndo, setWeeksUndo] = useState<FormData["weeks"] | null>(null);
  const [weeksError, setWeeksError] = useState<string | null>(null);
  const polishWeeks = async () => {
    const filled = data.weeks.some((w) => w.professor.trim() || w.student.trim());
    if (!filled) return setWeeksError("주차표에 메모를 먼저 적어주세요.");
    setWeeksBusy(true);
    setWeeksError(null);
    try {
      const r = await polish({ kind: "weeks", label: "주차별 세부 활동", memo: JSON.stringify(data.weeks), context: aiCtx });
      const next = data.weeks.map((w, i) => ({
        professor: w.professor.trim() ? r.weeks?.[i]?.professor ?? w.professor : "",
        student: w.student.trim() ? r.weeks?.[i]?.student ?? w.student : "",
      }));
      setWeeksUndo(data.weeks);
      up("weeks", next);
    } catch (e) {
      setWeeksError(e instanceof Error ? e.message : String(e));
    } finally {
      setWeeksBusy(false);
    }
  };

  // restore draft once
  useEffect(() => {
    const d = loadDraft();
    if (d) {
      setTemplateId(d.templateId);
      setData(d.data);
      setSavedAt(d.savedAt ?? null);
      if (typeof d.step === "number" && d.step >= 0 && d.step <= 2) setStep(d.step);
    }
    loadAttachments().then((a) => {
      setFiles(a);
      setLoaded(true);
    });
  }, []);

  // autosave text (debounced)
  useEffect(() => {
    if (!loaded) return;
    const t = setTimeout(() => {
      const at = new Date().toISOString();
      if (saveDraft({ templateId, data, savedAt: at, step })) setSavedAt(at);
    }, 600);
    return () => clearTimeout(t);
  }, [templateId, data, loaded, step]);

  useEffect(() => {
    if (loaded) saveAttachments(files);
  }, [files, loaded]);

  const up = <K extends keyof FormData>(key: K, value: FormData[K]) => setData((d) => ({ ...d, [key]: value }));
  const upIn = <K extends "applicant" | "intro" | "industry" | "strategies" | "reflection">(
    key: K,
    patch: Partial<FormData[K]>,
  ) => setData((d) => ({ ...d, [key]: { ...d[key], ...patch } }));

  const reset = async () => {
    if (!window.confirm("작성 중인 내용을 모두 지우고 새로 시작할까요?")) return;
    clearDraft();
    setData(emptyForm());
    setFiles(emptyAttachments());
    setSavedAt(null);
  };

  const download = async () => {
    setBusy(true);
    setError(null);
    try {
      const tpl = await fetch(`/templates/${cfg.file}`).then((r) => {
        if (!r.ok) throw new Error("서식 파일을 불러오지 못했습니다.");
        return r.arrayBuffer();
      });
      const attachments: Partial<Record<AttachmentKey, { data: Uint8Array; ext: string }[]>> = {};
      for (const k of Object.keys(cfg.attachments) as AttachmentKey[]) {
        attachments[k] = await Promise.all(
          files[k].map(async (f) => ({
            data: new Uint8Array(await f.blob.arrayBuffer()),
            ext: f.type.split("/")[1] ?? "png",
          })),
        );
      }
      const bytes = await fillPortfolio(tpl, cfg, {
        ...data,
        intro: { ...data.intro, developedAt: fmtDate(data.intro.developedAt), revisedAt: fmtDate(data.intro.revisedAt) },
        weeks: data.weeks,
        attachments,
        industry: cfg.industry ? data.industry : undefined,
      });
      const blob = new Blob([bytes as BlobPart], { type: "application/hwp+zip" });
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      const name = data.courseName.trim() || "결과포트폴리오";
      a.download = `${name}_학습자중심수업 결과 포트폴리오(${cfg.id}).hwpx`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const filled = (v: unknown) => (Array.isArray(v) ? v.length > 0 : typeof v === "string" ? v.trim() !== "" : !!v);
  const progress: [number, number][] = [
    (() => {
      const items = [
        data.courseType,
        data.grades,
        data.department,
        data.courseName,
        data.credits,
        data.enrollment,
        data.purpose,
        ...STRATEGY_KEYS.map((k) => data.strategies[k] ?? ""),
        data.applicant.names,
        data.applicant.affiliation,
        data.applicant.email,
        data.applicant.phone,
        data.consent,
      ];
      return [items.filter(filled).length, items.length];
    })(),
    (() => {
      const items: unknown[] = [
        data.intro.title,
        data.intro.source,
        data.intro.developedAt,
        data.weeks.some((w) => w.professor.trim() || w.student.trim()),
        ...(Object.keys(cfg.attachments) as AttachmentKey[]).map((k) => files[k]),
      ];
      if (cfg.industry) items.push(data.industry.company, data.industry.expertName, data.industry.roles, data.industry.details);
      return [items.filter(filled).length, items.length];
    })(),
    (() => {
      const items = Object.keys(cfg.reflectionLabels).map((k) => data.reflection[k as ReflectionKey] ?? "");
      return [items.filter(filled).length, items.length];
    })(),
  ];
  const STEPS = ["Ⅰ. 수업운영", "Ⅱ. 수업결과물", "Ⅲ. 수업성찰"];
  const goStep = (n: number) => {
    setStep(n);
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  return (
    <div className="page">
      <header className="topbar">
        <div className="topbar-inner">
          <div>
            <h1>학습자중심수업 결과 포트폴리오</h1>
            <p className="muted small">
              {savedAt ? `이 브라우저에 자동 저장됨 · ${new Date(savedAt).toLocaleTimeString("ko-KR")}` : "작성 내용은 이 브라우저에 자동 저장됩니다"}
            </p>
          </div>
          <div className="actions">
            <button className="btn ghost" onClick={reset}>
              새로 작성
            </button>
            <button className="btn primary" onClick={download} disabled={busy}>
              {busy ? "만드는 중…" : "한글(hwpx) 내려받기"}
            </button>
          </div>
        </div>
        <nav className="stepper" aria-label="작성 단계">
          {STEPS.map((label, i) => {
            const [done, total] = progress[i];
            return (
              <button
                key={label}
                className={`step ${step === i ? "current" : ""} ${done === total ? "complete" : ""}`}
                aria-current={step === i ? "step" : undefined}
                onClick={() => goStep(i)}
              >
                <span className="step-no">{done === total ? "✓" : i + 1}</span>
                <span className="step-text">
                  <span className="step-label">{label}</span>
                  <span className="step-count">
                    {done}/{total} 작성
                  </span>
                </span>
              </button>
            );
          })}
        </nav>
      </header>

      {error && <div className="alert">내려받기 실패: {error}</div>}

      <main className="content">
        {step === 0 && (
        <>
        <section id="s0" className="card">
          <h2>서식 선택</h2>
          <div className="template-grid">
            {Object.values(TEMPLATES).map((t) => (
              <button
                key={t.id}
                className={`template ${t.id === templateId ? "selected" : ""}`}
                onClick={() => setTemplateId(t.id)}
              >
                <strong>{t.id}</strong>
                <span>{t.title.replace(/^.*?\(/, "").replace(/\)$/, "")}</span>
              </button>
            ))}
          </div>
        </section>

        <section className="card draft-card">
          <h2>✨ AI 초안 도우미</h2>
          <p className="muted small">
            교과목 정보와 수업 메모를 적고 버튼을 누르면, {cfg.id} 작성 사례의 문체를 참고해 Ⅰ~Ⅲ단계의 빈 서술 칸에 초안을 채워 드려요. 이미 쓴 칸은 건드리지 않습니다.
          </p>
          <div className="grid2">
            <Field label="교과목명">
              <input value={data.courseName} placeholder={`예) ${ex.source.course}`} onChange={(e) => up("courseName", e.target.value)} />
            </Field>
            <Field label="개설학과(부)(전공)">
              <input value={data.department} placeholder={`예) ${ex.source.department}`} onChange={(e) => up("department", e.target.value)} />
            </Field>
          </div>
          <Field label="수업 메모" hint="선택 · 주요 활동, 팀 구성, 사용 도구, 평가 방식, 느낀 점 등 아는 만큼">
            <textarea
              rows={4}
              value={data.overview ?? ""}
              placeholder={"예) 4~5명 팀, 지역 문제 시나리오 2개로 PBL 진행\n매주 성찰일지, 중간·기말 발표, 동료평가\n학생들이 근거 찾기를 어려워했음"}
              onChange={(e) => up("overview", e.target.value)}
            />
          </Field>
          <div className="row">
            <button className="btn ai" onClick={runDraft} disabled={draftBusy}>
              {draftBusy ? "초안 만드는 중… (20~40초)" : "✨ 빈 칸 AI 초안 채우기"}
            </button>
            {draftUndo && (
              <button
                className="btn ghost small"
                onClick={() => {
                  setData(draftUndo);
                  setDraftUndo(null);
                  setDraftMsg("초안을 채우기 전으로 되돌렸어요.");
                }}
              >
                되돌리기
              </button>
            )}
            {draftMsg && <span className="ok-text">{draftMsg}</span>}
            {draftError && <span className="error-text">{draftError}</span>}
          </div>
        </section>

        <section id="s1" className="card">
          <h2>Ⅰ. 수업운영</h2>

          <div className="grid2">
            <Field label="교과유형">
              <Checks
                options={["전공필수", "전공선택", "교양"]}
                value={data.courseType}
                onToggle={(v) => up("courseType", toggle(data.courseType, v as never))}
              />
            </Field>
            <Field label="수강학년">
              <Checks
                options={["1학년", "2학년", "3학년", "4학년", "5학년", "6학년"]}
                value={data.grades}
                onToggle={(v) => up("grades", toggle(data.grades, v as never))}
              />
            </Field>
            <Field label="운영형태">
              <div className="row">
                <Radios
                  options={["단독운영", "코티칭", "팀티칭"]}
                  value={data.operation.type}
                  onChange={(v) => up("operation", { ...data.operation, type: v as FormData["operation"]["type"] })}
                />
                {data.operation.type !== "단독운영" && (
                  <label className="inline">
                    <input
                      type="number"
                      min={2}
                      className="num"
                      value={data.operation.count ?? ""}
                      onChange={(e) => up("operation", { ...data.operation, count: +e.target.value || undefined })}
                    />
                    명
                  </label>
                )}
              </div>
            </Field>
            <Field label="분반여부">
              <div className="row">
                <Radios
                  options={["예", "아니오"]}
                  value={data.split.yes ? "예" : "아니오"}
                  onChange={(v) => up("split", { ...data.split, yes: v === "예" })}
                />
                {data.split.yes && (
                  <label className="inline">
                    <input
                      type="number"
                      min={2}
                      className="num"
                      value={data.split.count ?? ""}
                      onChange={(e) => up("split", { ...data.split, count: +e.target.value || undefined })}
                    />
                    개 분반
                  </label>
                )}
              </div>
            </Field>
            <Field label="개설학과(부)(전공)">
              <input value={data.department} onChange={(e) => up("department", e.target.value)} />
            </Field>
            <Field label="교과목명">
              <input value={data.courseName} onChange={(e) => up("courseName", e.target.value)} />
            </Field>
            <Field label="학점-강의-실습" hint="예: 3-2-2">
              <input value={data.credits} placeholder="3-3-0" onChange={(e) => up("credits", e.target.value)} />
            </Field>
            <Field label="수강규모">
              <label className="inline">
                <input
                  type="number"
                  min={1}
                  className="num"
                  value={data.enrollment}
                  onChange={(e) => up("enrollment", e.target.value)}
                />
                명
              </label>
            </Field>
            <Field label="전용강의실 사용">
              <Radios
                options={["예", "아니오"]}
                value={data.dedicatedRoom ? "예" : "아니오"}
                onChange={(v) => up("dedicatedRoom", v === "예")}
              />
            </Field>
            <Field label="구분">
              <span className="badge">{cfg.id}</span>
            </Field>
          </div>

          <LongField
            label="수업목적"
            hint="학습자중심수업의 수업목적"
            ai={{ kind: "purpose", ctx: aiCtx }}
            example={ex.purpose}
            value={data.purpose}
            onChange={(v) => up("purpose", v)}
          />

          <h3>수업 운영 및 평가 전략</h3>
          {STRATEGY_GROUPS.map((g) => (
            <div key={g.area} className="group">
              <div className="group-title">{g.area}</div>
              {g.keys.map((k) => (
                <LongField
                  key={k}
                  label={cfg.strategyLabels[k]}
                  rows={2}
                  ai={{ kind: "strategy", ctx: aiCtx }}
                  example={ex.strategies[k]}
                  value={data.strategies[k] ?? ""}
                  onChange={(v) => upIn("strategies", { [k]: v })}
                />
              ))}
            </div>
          ))}

          <h3>신청자 정보</h3>
          <div className="grid2">
            <Field label="성명" hint="교수자가 여러 명이면 모두 기재">
              <input value={data.applicant.names} onChange={(e) => upIn("applicant", { names: e.target.value })} />
            </Field>
            <Field label="소속">
              <input
                value={data.applicant.affiliation}
                onChange={(e) => upIn("applicant", { affiliation: e.target.value })}
              />
            </Field>
            <Field label="e-mail">
              <input
                type="email"
                value={data.applicant.email}
                onChange={(e) => upIn("applicant", { email: e.target.value })}
              />
            </Field>
            <Field label="Tel">
              <input value={data.applicant.phone} onChange={(e) => upIn("applicant", { phone: e.target.value })} />
            </Field>
          </div>
          <label className="consent">
            <input type="checkbox" checked={data.consent} onChange={(e) => up("consent", e.target.checked)} />
            개인정보수집활용에 동의합니다 (필수)
          </label>
        </section>
        </>
        )}

        {step === 1 && (
        <section id="s2" className="card">
          <h2>Ⅱ. 수업결과물</h2>

          <h3>{cfg.intro.heading}</h3>
          <div className="grid2">
            <Field label={cfg.intro.title}>
              <input value={data.intro.title} placeholder={`예) ${ex.intro.title}`} onChange={(e) => upIn("intro", { title: e.target.value })} />
            </Field>
            <Field label={cfg.intro.source}>
              <input value={data.intro.source} placeholder={`예) ${ex.intro.source}`} onChange={(e) => upIn("intro", { source: e.target.value })} />
            </Field>
            <Field label={cfg.intro.developedAt}>
              <input
                type="date"
                value={data.intro.developedAt}
                onChange={(e) => upIn("intro", { developedAt: e.target.value })}
              />
            </Field>
            <Field label="수정일자">
              <input
                type="date"
                value={data.intro.revisedAt}
                onChange={(e) => upIn("intro", { revisedAt: e.target.value })}
              />
            </Field>
          </div>

          <h3>2. 주차별 세부 활동</h3>
          <p className="muted small">{cfg.weeksHint}을 주차별로 메모해 두고 &quot;AI로 다듬기&quot;를 누르면 문장으로 정리됩니다.</p>
          <div className="weeks">
            <div className="weeks-head">
              <span>주차</span>
              <span>교수자</span>
              <span>학습자</span>
              <span />
            </div>
            {data.weeks.map((w, i) => (
              <div key={i} className="weeks-row">
                <span className="week-no">{i + 1}</span>
                <textarea
                  rows={2}
                  aria-label={`${i + 1}주차 교수자`}
                  placeholder={ex.weeks[i] ? `예) ${ex.weeks[i].professor}` : undefined}
                  value={w.professor}
                  onChange={(e) =>
                    up(
                      "weeks",
                      data.weeks.map((x, j) => (j === i ? { ...x, professor: e.target.value } : x)),
                    )
                  }
                />
                <textarea
                  rows={2}
                  aria-label={`${i + 1}주차 학습자`}
                  placeholder={ex.weeks[i] ? `예) ${ex.weeks[i].student}` : undefined}
                  value={w.student}
                  onChange={(e) =>
                    up(
                      "weeks",
                      data.weeks.map((x, j) => (j === i ? { ...x, student: e.target.value } : x)),
                    )
                  }
                />
                <button
                  className="icon"
                  title="이 주차 삭제"
                  onClick={() => up("weeks", data.weeks.filter((_, j) => j !== i))}
                  disabled={data.weeks.length <= 1}
                >
                  ×
                </button>
              </div>
            ))}
            <div className="row">
              <button className="btn ghost small" onClick={() => up("weeks", [...data.weeks, { professor: "", student: "" }])}>
                + 주차 추가
              </button>
              <button className="btn ai small" onClick={polishWeeks} disabled={weeksBusy}>
                {weeksBusy ? "다듬는 중…" : "✨ 주차표 AI로 다듬기"}
              </button>
              {weeksUndo && (
                <button
                  className="btn ghost small"
                  onClick={() => {
                    up("weeks", weeksUndo);
                    setWeeksUndo(null);
                  }}
                >
                  되돌리기
                </button>
              )}
              {weeksError && <span className="error-text">{weeksError}</span>}
            </div>
          </div>

          {(Object.keys(cfg.attachments) as AttachmentKey[]).map((k, i) => (
            <AttachmentBox
              key={k}
              title={`${i + 3}. ${cfg.attachments[k]!.label} 첨부`}
              hint={cfg.attachments[k]!.hint}
              items={files[k]}
              onChange={(items) => setFiles((f) => ({ ...f, [k]: items }))}
            />
          ))}

          {cfg.industry && (
            <>
              <h3>{Object.keys(cfg.attachments).length + 3}. 현장연계 사항</h3>
              <div className="grid2">
                <Field label="현장명(기업/기관명)">
                  <input value={data.industry.company} onChange={(e) => upIn("industry", { company: e.target.value })} />
                </Field>
                <Field label="현장 전문가 성명">
                  <input
                    value={data.industry.expertName}
                    onChange={(e) => upIn("industry", { expertName: e.target.value })}
                  />
                </Field>
                <Field label="직급/업무분야">
                  <input
                    value={data.industry.expertPosition}
                    onChange={(e) => upIn("industry", { expertPosition: e.target.value })}
                  />
                </Field>
                <Field label="이메일 주소">
                  <input
                    type="email"
                    value={data.industry.expertEmail}
                    onChange={(e) => upIn("industry", { expertEmail: e.target.value })}
                  />
                </Field>
              </div>
              <Field label="현장전문가 참여 역할">
                <div className="row">
                  <Checks
                    options={ROLE_OPTIONS}
                    value={data.industry.roles}
                    onToggle={(v) => upIn("industry", { roles: toggle(data.industry.roles, v) })}
                  />
                  {data.industry.roles.includes("기타") && (
                    <input
                      className="short"
                      placeholder="기타 역할"
                      value={data.industry.roleOther ?? ""}
                      onChange={(e) => upIn("industry", { roleOther: e.target.value })}
                    />
                  )}
                </div>
              </Field>
              <LongField
                label="현장연계 사항"
                hint="현장 전문가 참여 역할 및 현장연계에 대한 주요 사항"
                ai={{ kind: "industry", ctx: aiCtx }}
                example={ex.industryDetails}
                value={data.industry.details}
                onChange={(v) => upIn("industry", { details: v })}
              />
            </>
          )}
        </section>
        )}

        {step === 2 && (
        <section id="s3" className="card">
          <h2>Ⅲ. 수업성찰</h2>
          <p className="muted small">교과목 전체가 아니라 본 학습자중심수업에 대해 적어주세요.</p>
          {(Object.entries(cfg.reflectionLabels) as [ReflectionKey, string][]).map(([k, label]) => (
            <LongField
              key={k}
              label={label}
              rows={4}
              ai={{ kind: "reflection", ctx: aiCtx }}
              example={ex.reflection[k]}
              value={data.reflection[k] ?? ""}
              onChange={(v) => upIn("reflection", { [k]: v })}
            />
          ))}
        </section>
        )}

        <div className="bottom-actions">
          {step > 0 && (
            <button className="btn ghost" onClick={() => goStep(step - 1)}>
              ← 이전: {STEPS[step - 1]}
            </button>
          )}
          <span className="spacer" />
          {step < STEPS.length - 1 ? (
            <button className="btn primary" onClick={() => goStep(step + 1)}>
              다음: {STEPS[step + 1]} →
            </button>
          ) : (
            <button className="btn primary" onClick={download} disabled={busy}>
              {busy ? "만드는 중…" : "한글(hwpx) 내려받기"}
            </button>
          )}
        </div>
      </main>
    </div>
  );
}

// ---------- small components ----------

function Field({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <div className="field">
      <div className="label">
        {label}
        {hint && <span className="hint">{hint}</span>}
      </div>
      {children}
    </div>
  );
}

function LongField(props: {
  label: string;
  hint?: string;
  value: string;
  rows?: number;
  onChange: (v: string) => void;
  ai?: { kind: PolishKind; ctx: AiCtx };
  /** text from an excellent sample, shown as a grey hint */
  example?: string;
}) {
  const [showExample, setShowExample] = useState(false);
  const [busy, setBusy] = useState(false);
  const [suggestion, setSuggestion] = useState<string | null>(null);
  const [undo, setUndo] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const run = async () => {
    if (!props.ai) return;
    if (!props.value.trim()) return setError("메모를 먼저 적어주세요.");
    setBusy(true);
    setError(null);
    try {
      const r = await polish({ kind: props.ai.kind, label: props.label, memo: props.value, context: props.ai.ctx });
      setSuggestion(r.text ?? "");
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="field">
      <div className="label">
        {props.label}
        {props.hint && <span className="hint">{props.hint}</span>}
        {props.ai && (
          <span className="label-actions">
            {props.example && (
              <button className="link" onClick={() => setShowExample((v) => !v)}>
                {showExample ? "예시 닫기" : "작성 사례 보기"}
              </button>
            )}
            {undo !== null && (
              <button
                className="link"
                onClick={() => {
                  props.onChange(undo);
                  setUndo(null);
                }}
              >
                메모로 되돌리기
              </button>
            )}
            <button className="btn ai small" onClick={run} disabled={busy}>
              {busy ? "다듬는 중…" : "✨ AI로 다듬기"}
            </button>
          </span>
        )}
      </div>
      <textarea
        rows={props.rows ?? 3}
        value={props.value}
        placeholder={
          props.example ? `예시)\n${props.example}` : props.ai ? "메모나 개요만 적어도 됩니다" : undefined
        }
        onChange={(e) => props.onChange(e.target.value)}
      />
      {showExample && props.example && (
        <div className="example">
          <div className="example-title">작성 사례 예시 · 그대로 쓰지 말고 우리 수업에 맞게 참고하세요</div>
          <div className="example-text">{props.example}</div>
        </div>
      )}
      {error && <div className="error-text">{error}</div>}
      {suggestion !== null && (
        <div className="suggestion">
          <div className="suggestion-title">AI 제안</div>
          <div className="suggestion-text">{suggestion}</div>
          <div className="row">
            <button
              className="btn primary small"
              onClick={() => {
                setUndo(props.value);
                props.onChange(suggestion);
                setSuggestion(null);
              }}
            >
              적용
            </button>
            <button className="btn ghost small" onClick={run} disabled={busy}>
              다시 생성
            </button>
            <button className="btn ghost small" onClick={() => setSuggestion(null)}>
              닫기
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

function Checks(props: { options: string[]; value: string[]; onToggle: (v: string) => void }) {
  return (
    <div className="choices">
      {props.options.map((o) => (
        <label key={o} className={`choice ${props.value.includes(o) ? "on" : ""}`}>
          <input type="checkbox" checked={props.value.includes(o)} onChange={() => props.onToggle(o)} />
          {o}
        </label>
      ))}
    </div>
  );
}

function Radios(props: { options: string[]; value: string; onChange: (v: string) => void }) {
  return (
    <div className="choices">
      {props.options.map((o) => (
        <label key={o} className={`choice ${props.value === o ? "on" : ""}`}>
          <input type="radio" checked={props.value === o} onChange={() => props.onChange(o)} />
          {o}
        </label>
      ))}
    </div>
  );
}

function AttachmentBox(props: {
  title: string;
  hint: string;
  items: Attachments[AttachmentKey];
  onChange: (items: Attachments[AttachmentKey]) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [drag, setDrag] = useState(false);
  const urls = useMemo(() => props.items.map((i) => URL.createObjectURL(i.blob)), [props.items]);
  useEffect(() => () => urls.forEach((u) => URL.revokeObjectURL(u)), [urls]);

  const [progress, setProgress] = useState<string | null>(null);
  const [skipped, setSkipped] = useState<string[]>([]);
  const add = async (list: FileList | null) => {
    if (!list || !list.length) return;
    const files = Array.from(list);
    setProgress("변환 준비 중");
    try {
      const r = await convertFiles(files, setProgress);
      setSkipped(r.skipped);
      props.onChange([...props.items, ...r.images.map((f) => ({ id: crypto.randomUUID(), ...f }))]);
    } finally {
      setProgress(null);
      if (input.current) input.current.value = "";
    }
  };
  const move = (i: number, d: -1 | 1) => {
    const next = [...props.items];
    const j = i + d;
    if (j < 0 || j >= next.length) return;
    [next[i], next[j]] = [next[j], next[i]];
    props.onChange(next);
  };

  return (
    <div className="attach">
      <h3>{props.title}</h3>
      <p className="muted small">{props.hint}</p>
      <div
        className={`drop ${drag ? "drag" : ""}`}
        onClick={() => input.current?.click()}
        onDragOver={(e) => {
          e.preventDefault();
          setDrag(true);
        }}
        onDragLeave={() => setDrag(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDrag(false);
          add(e.dataTransfer.files);
        }}
      >
        {progress ?? "파일을 끌어다 놓거나 눌러서 선택하세요 (PDF, png, jpg)"}
        <input ref={input} type="file" accept={ACCEPT} multiple hidden onChange={(e) => add(e.target.files)} />
      </div>
      {skipped.length > 0 && <div className="error-text">넣지 못한 파일: {skipped.join(", ")}</div>}
      {props.items.length > 0 && (
        <ul className="thumbs">
          {props.items.map((it, i) => (
            <li key={it.id}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={urls[i]} alt={it.name} />
              <span className="thumb-name" title={it.name}>
                {it.name}
              </span>
              <div className="thumb-actions">
                <button className="icon" title="앞으로" onClick={() => move(i, -1)} disabled={i === 0}>
                  ‹
                </button>
                <button className="icon" title="뒤로" onClick={() => move(i, 1)} disabled={i === props.items.length - 1}>
                  ›
                </button>
                <button className="icon" title="삭제" onClick={() => props.onChange(props.items.filter((x) => x.id !== it.id))}>
                  ×
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
