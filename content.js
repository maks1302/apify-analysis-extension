(() => {
  "use strict";

  const MESSAGE_SOURCE = "apify-earnings-dashboard";
  const STORAGE_KEY = "apifyEarningsMonths";
  const QUALITY_STORAGE_KEY = "apifyActorQuality";
  const UI_ID = "apify-earnings-extension-root";
  const SUPPORT_URL = "https://github.com/maks1302/apify-analysis-extension/issues";
  const LOGO_MARK = `<img class="ae-product-logo" src="${chrome.runtime.getURL("logo.svg")}" alt="" aria-hidden="true" />`;
  let months = {};
  let actorQuality = {};
  let selectedMonth = null;
  let timeframe = "month";
  let yearlySelection = null;
  let panelOpen = false;
  let panelFullscreen = false;
  let activeView = "overview";
  let dailyMetric = "revenueUsd";
  let healthMetric = "problemRuns";
  let runMetric = "FAILED";
  let runInspectorStatus = "FAILED";
  let userMetric = "payingUsers";
  let selectedActorIds = null;
  let actorQuery = "";
  const earningsSelection = new Set();
  let dateRange;
  let rangeDraft;
  let rangeQueue = [];
  let rangeRequest = null;
  let actorPickerOpen = false;
  let helpOpen = false;
  const expandedQualityActorIds = new Set();
  const expandedMarketingActorIds = new Set();
  const expandedChartLegends = new Set();
  let pendingMonth = null;
  let comparisonMonthRequest = null;
  const dailyLoadStatus = {};
  const runLoadStatus = {};
  const sharedRunsByMonth = {};
  const sharedRunsLoadStatus = {};
  let sharedRunsRequestTimer = null;
  let pendingSharedRunsSignature = "";
  const userLoadStatus = {};
  const qualityLoadStatus = {};
  const marketingLoadStatus = {};
  const monthLoadStatus = {};
  let backgroundRenderTimer = null;
  let backgroundRenderPending = false;
  let dashboardPointerActive = false;

  function scheduleRender() {
    backgroundRenderPending = true;
    if (backgroundRenderTimer !== null) return;
    backgroundRenderTimer = window.setTimeout(() => {
      backgroundRenderTimer = null;
      if (dashboardPointerActive) {
        scheduleRender();
        return;
      }
      if (!backgroundRenderPending) return;
      backgroundRenderPending = false;
      render();
    }, 100);
  }

  const number = (value) => Number.isFinite(Number(value)) ? Number(value) : 0;
  const money = (value) => new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(number(value));
  const compactMoney = (value) => new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    notation: "compact",
    maximumFractionDigits: 1,
  }).format(number(value));
  const percent = (value) => `${(number(value) * 100).toFixed(1)}%`;
  const integer = (value) => new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 }).format(number(value));
  const compactInteger = (value) => new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 }).format(number(value));

  const actorSelected = (actorId) => selectedActorIds === null || selectedActorIds.has(actorId);
  const selectedActors = (data) => (data?.actorBreakdown?.actors || []).filter((actor) => actorSelected(actor.id));

  function sharedRunsSelection(data) {
    const allIds = (data?.actorBreakdown?.actors || []).map((actor) => actor.id);
    const actorIds = selectedActorIds === null ? allIds : allIds.filter((id) => selectedActorIds.has(id));
    return {
      actorIds,
      signature: selectedActorIds === null ? "all" : actorIds.slice().sort().join(",") || "none",
    };
  }

  const sharedRunsCacheKey = (month, signature, runStatus) => `${month}|${signature}|${runStatus}`;

  function requestSharedRuns(data, { force = false, immediate = false } = {}) {
    if (!data?.month) return;
    const selection = sharedRunsSelection(data);
    const runStatuses = ["FAILED", "TIMED-OUT", "ABORTED", "SUCCEEDED"];
    const requestKey = `${data.month}|${selection.signature}`;
    const cacheKeys = runStatuses.map((runStatus) => sharedRunsCacheKey(data.month, selection.signature, runStatus));
    if (!selection.actorIds.length) {
      runStatuses.forEach((runStatus, index) => {
        const cacheKey = cacheKeys[index];
        sharedRunsByMonth[cacheKey] = {
          runs: [],
          matchingCount: 0,
          isCapped: false,
          scannedRuns: 0,
          scannedActors: 0,
          failedActors: 0,
          loadedAt: new Date().toISOString(),
          querySignature: selection.signature,
          runStatus,
        };
        sharedRunsLoadStatus[cacheKey] = { status: "complete", message: "", querySignature: selection.signature, runStatus };
      });
      return;
    }
    const allLoaded = cacheKeys.every((cacheKey) => Boolean(sharedRunsByMonth[cacheKey]));
    const hasLoading = cacheKeys.some((cacheKey) => sharedRunsLoadStatus[cacheKey]?.status === "loading");
    const hasError = cacheKeys.some((cacheKey) => sharedRunsLoadStatus[cacheKey]?.status === "error");
    if (!force && (allLoaded || hasLoading || hasError || pendingSharedRunsSignature === requestKey)) return;
    if (sharedRunsRequestTimer !== null) window.clearTimeout(sharedRunsRequestTimer);
    pendingSharedRunsSignature = requestKey;
    const dispatch = () => {
      sharedRunsRequestTimer = null;
      pendingSharedRunsSignature = "";
      runStatuses.forEach((runStatus, index) => {
        sharedRunsLoadStatus[cacheKeys[index]] = { status: "loading", message: "", querySignature: selection.signature, runStatus };
      });
      window.postMessage({
        source: MESSAGE_SOURCE,
        type: "REQUEST_SHARED_RUNS",
        month: data.month,
        actorIds: selection.actorIds,
        querySignature: selection.signature,
      }, window.location.origin);
      scheduleRender();
    };
    if (immediate) dispatch();
    else sharedRunsRequestTimer = window.setTimeout(dispatch, 300);
  }

  function localDateKey(date = new Date()) {
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, "0");
    const day = String(date.getDate()).padStart(2, "0");
    return `${year}-${month}-${day}`;
  }

  function offsetMonth(month, offset) {
    const match = String(month || "").match(/^(\d{4})-(\d{2})$/);
    if (!match) return "";
    const date = new Date(2000, 0, 1);
    date.setFullYear(Number(match[1]), Number(match[2]) - 1 + offset, 1);
    return `${String(date.getFullYear()).padStart(4, "0")}-${String(date.getMonth() + 1).padStart(2, "0")}`;
  }

  function dateIsVisibleForMonth(date, month) {
    const selected = String(month || "").slice(0, 7);
    if (!selected) return true;
    if (!date.startsWith(`${selected}-`)) return false;
    const today = localDateKey();
    const currentMonth = today.slice(0, 7);
    if (selected < currentMonth) return true;
    if (selected > currentMonth) return false;
    return date <= today;
  }

  function unwrapStats(value) {
    if (!value || typeof value !== "object") return {};
    return value.payingUsersUsd && typeof value.payingUsersUsd === "object"
      ? value.payingUsersUsd
      : value;
  }

  function sanitizeStats(value) {
    const stats = unwrapStats(value);
    const revenueUsd = number(stats.revenueUsd);
    const profitUsd = number(stats.profitUsd);
    return {
      revenueUsd,
      profitUsd,
      margin: Number.isFinite(Number(stats.margin))
        ? Number(stats.margin)
        : revenueUsd ? profitUsd / revenueUsd : 0,
      costUsd: Number.isFinite(Number(stats.costUsd))
        ? Number(stats.costUsd)
        : revenueUsd - profitUsd,
    };
  }

  function normalizePayload(payload, requestedMonth) {
    if (!payload || typeof payload !== "object") return null;
    const source = payload.dailyProfitMarginStats;
    if (!source || typeof source !== "object") return null;

    const daily = Object.entries(source)
      .filter(([date]) => /^\d{4}-\d{2}-\d{2}$/.test(date))
      .map(([date, value]) => ({ date, ...sanitizeStats(value) }))
      .sort((a, b) => a.date.localeCompare(b.date));

    if (!daily.length) return null;

    const fallbackTotal = daily.reduce((total, day) => ({
      revenueUsd: total.revenueUsd + day.revenueUsd,
      profitUsd: total.profitUsd + day.profitUsd,
      costUsd: total.costUsd + day.costUsd,
    }), { revenueUsd: 0, profitUsd: 0, costUsd: 0 });

    const hasTotal = payload.totalProfitMarginStats && typeof payload.totalProfitMarginStats === "object";
    const total = hasTotal ? sanitizeStats(payload.totalProfitMarginStats) : {
      ...fallbackTotal,
      margin: fallbackTotal.revenueUsd ? fallbackTotal.profitUsd / fallbackTotal.revenueUsd : 0,
    };

    const inferredMonth = daily[0].date.slice(0, 7);
    return {
      month: (requestedMonth || inferredMonth).slice(0, 7),
      capturedAt: new Date().toISOString(),
      daily,
      total,
    };
  }

  function safeImageUrl(value) {
    try {
      const url = new URL(value);
      return url.protocol === "https:" ? url.href : "";
    } catch {
      return "";
    }
  }

  function plainText(value) {
    if (!value) return "";
    const element = document.createElement("div");
    element.innerHTML = String(value);
    return String(element.textContent || "").replace(/\s+/g, " ").trim();
  }

  function firstHttpsLink(value) {
    if (!value) return "";
    const element = document.createElement("div");
    element.innerHTML = String(value);
    const href = element.querySelector("a[href]")?.getAttribute("href");
    return safeImageUrl(href);
  }

  function normalizeActorQuality(payload, actorId) {
    if (!payload || typeof payload !== "object") return null;
    const basic = payload.basicInfo || {};
    const stats = basic.stats || {};
    const scores = payload.scores || {};
    const metrics = payload.metrics || {};
    const feedback = payload.feedback || {};
    const runStats = metrics.publicActorRunStats30Days || stats.publicActorRunStats30Days || {};
    const pricing = Array.isArray(basic.pricingInfos) ? basic.pricingInfos.at(-1) || {} : {};
    const firstNumber = (...values) => {
      const value = values.find((item) => item !== null && item !== undefined && item !== "" && Number.isFinite(Number(item)));
      return number(value);
    };

    return {
      id: String(basic._id || actorId || ""),
      name: String(basic.name || ""),
      title: String(basic.title || basic.name || "Unknown actor"),
      username: String(basic.username || ""),
      pictureUrl: safeImageUrl(basic.pictureUrl),
      description: plainText(basic.description),
      categories: Array.isArray(basic.categories) ? basic.categories.map(String) : [],
      isPublic: Boolean(basic.isPublic),
      isDeprecated: Boolean(basic.isDeprecated),
      notice: String(basic.notice || "NONE"),
      memoryMbytes: number(basic.defaultRunOptions?.memoryMbytes),
      timeoutSecs: number(basic.defaultRunOptions?.timeoutSecs),
      pricingModel: String(pricing.pricingModel || "Unknown"),
      hasQualityScore: scores.actorQuality !== null && scores.actorQuality !== undefined && Number.isFinite(Number(scores.actorQuality)),
      quality: number(scores.actorQuality),
      qualityPercentile: number(scores.actorQualityPercentile),
      hasInputSchema: Boolean(scores.hasInputSchema),
      hasOutputSchema: Boolean(scores.hasOutputSchema),
      hasReadme: Boolean(scores.hasReadme),
      bookmarks: firstNumber(metrics.bookmarkCount, stats.bookmarkCount),
      reviewCount: firstNumber(metrics.actorReviewCount, stats.actorReviewCount),
      reviewRating: firstNumber(metrics.actorReviewRating, stats.actorReviewRating),
      totalBuilds: firstNumber(metrics.totalBuilds, stats.totalBuilds),
      totalRuns: firstNumber(metrics.totalRuns, stats.totalRuns),
      totalUsers: firstNumber(metrics.totalUsers, stats.totalUsers),
      users7Days: firstNumber(metrics.totalUsers7Days, stats.totalUsers7Days),
      users30Days: firstNumber(metrics.totalUsers30Days, stats.totalUsers30Days),
      users90Days: firstNumber(metrics.totalUsers90Days, stats.totalUsers90Days),
      lastRunStartedAt: String(metrics.lastRunStartedAt || stats.lastRunStartedAt || ""),
      createdAt: String(basic.createdAt || metrics.createdAt || ""),
      firstPublishedAt: String(basic.firstPublishedAt || ""),
      issueResponseTimeDays: metrics.issueResponseTimeDays == null ? null : number(metrics.issueResponseTimeDays),
      runSuccessRate: Number.isFinite(Number(metrics.runSuccessRate))
        ? Number(metrics.runSuccessRate)
        : number(runStats.TOTAL) ? number(runStats.SUCCEEDED) / number(runStats.TOTAL) : 0,
      runs30Days: {
        total: number(runStats.TOTAL),
        succeeded: number(runStats.SUCCEEDED),
        failed: number(runStats.FAILED),
        aborted: number(runStats.ABORTED),
        timedOut: number(runStats["TIMED-OUT"]),
      },
      praises: Array.isArray(feedback.praises) ? feedback.praises.map((item) => ({
        title: plainText(item?.title),
        description: plainText(item?.description),
        percentile: number(item?.percentile),
      })) : [],
      improvements: Array.isArray(feedback.improvements) ? feedback.improvements.map((item) => ({
        id: String(item?.id || ""),
        title: plainText(item?.title),
        description: plainText(item?.description),
        link: firstHttpsLink(item?.description),
      })) : [],
      errors: Array.isArray(payload.errors) ? payload.errors.map(String) : [],
      capturedAt: new Date().toISOString(),
    };
  }

  async function saveActorQuality(quality) {
    if (!quality?.id) return;
    actorQuality[quality.id] = quality;
    await chrome.storage.local.set({ [QUALITY_STORAGE_KEY]: actorQuality });
    scheduleRender();
  }

  function normalizeActorBreakdown(payload, requestedMonth) {
    if (!payload || !Array.isArray(payload.monetizationPerActor)) return null;
    const actors = payload.monetizationPerActor.map((item) => {
      const actor = item?.actor || {};
      const runs = item?.runsStats || {};
      const earnings = item?.earningsStats || {};
      const users = item?.usersStats || {};
      const pricing = item?.currentPricingInfo || {};
      const totalRuns = number(runs.TOTAL);
      const successfulRuns = number(runs.SUCCEEDED);

      return {
        id: String(actor._id || ""),
        name: String(actor.name || "Unknown actor"),
        title: String(actor.title || actor.name || "Unknown actor"),
        username: String(actor.username || ""),
        pictureUrl: safeImageUrl(actor.pictureUrl),
        revenueUsd: number(earnings.totalRevenueUsd),
        costUsd: number(earnings.totalCostUsd),
        profitUsd: number(earnings.totalProfitUsd),
        freeUsers: number(users.freeUsers),
        payingUsers: number(users.payingUsers),
        totalRuns,
        successfulRuns,
        failedRuns: number(runs.FAILED),
        abortedRuns: number(runs.ABORTED),
        timedOutRuns: number(runs["TIMED-OUT"]),
        results: number(runs.RESULTS),
        chargedResults: number(item?.chargedResults),
        successRate: totalRuns ? successfulRuns / totalRuns : 0,
        margin: number(earnings.totalRevenueUsd)
          ? number(earnings.totalProfitUsd) / number(earnings.totalRevenueUsd)
          : 0,
        pricingModel: String(pricing.pricingModel || "Unknown"),
      };
    }).sort((a, b) => b.profitUsd - a.profitUsd);

    const inferredMonth = requestedMonth || new Date().toISOString().slice(0, 7);
    return {
      month: inferredMonth.slice(0, 7),
      capturedAt: new Date().toISOString(),
      currentMonthProfitUsd: number(payload.currentMonthProfitUsd),
      previousMonthProfitUsd: number(payload.previousMonthProfitUsd),
      actors,
    };
  }

  async function saveProfitMonth(monthData, { background = false } = {}) {
    months[monthData.month] = { ...months[monthData.month], ...monthData };
    if (!background && comparisonMonthRequest?.target !== monthData.month) selectedMonth = monthData.month;
    await chrome.storage.local.set({ [STORAGE_KEY]: months });
    scheduleRender();
  }

  function cleanActorDailySeries(monthData) {
    const actorDaily = monthData?.actorDaily;
    if (!actorDaily || typeof actorDaily !== "object") return { monthData, changed: false };
    const knownActorIds = new Set((monthData?.actorBreakdown?.actors || []).map((actor) => actor.id));
    const entries = Object.entries(actorDaily).filter(([actorId]) => (
      actorId
      && !actorId.includes(",")
      && (!knownActorIds.size || knownActorIds.has(actorId))
    ));
    if (entries.length === Object.keys(actorDaily).length) return { monthData, changed: false };
    return {
      monthData: { ...monthData, actorDaily: Object.fromEntries(entries) },
      changed: true,
    };
  }

  function cleanStoredActorDailySeries(storedMonths) {
    let changed = false;
    const cleanedMonths = Object.fromEntries(Object.entries(storedMonths).map(([month, monthData]) => {
      const cleaned = cleanActorDailySeries(monthData);
      changed ||= cleaned.changed;
      return [month, cleaned.monthData];
    }));
    return { months: cleanedMonths, changed };
  }

  async function saveActorBreakdown(breakdown, { background = false } = {}) {
    const nextMonth = {
      ...months[breakdown.month],
      month: breakdown.month,
      actorBreakdown: breakdown,
    };
    months[breakdown.month] = cleanActorDailySeries(nextMonth).monthData;
    if (!background && comparisonMonthRequest?.target !== breakdown.month) selectedMonth = breakdown.month;
    await chrome.storage.local.set({ [STORAGE_KEY]: months });
    scheduleRender();
  }

  function normalizeActorDaily(payload) {
    const source = payload?.dailyProfitMarginStats;
    if (!source || typeof source !== "object") return null;
    const daily = Object.entries(source)
      .filter(([date]) => /^\d{4}-\d{2}-\d{2}$/.test(date))
      .map(([date, value]) => ({ date, ...sanitizeStats(value) }))
      .sort((a, b) => a.date.localeCompare(b.date));
    return daily.length ? daily : null;
  }

  async function saveActorDaily(month, actorId, daily) {
    const key = String(month || "").slice(0, 7);
    const normalizedActorId = String(actorId || "").trim();
    if (!key || !normalizedActorId || normalizedActorId.includes(",") || !daily) return;
    const knownActorIds = new Set((months[key]?.actorBreakdown?.actors || []).map((actor) => actor.id));
    if (knownActorIds.size && !knownActorIds.has(normalizedActorId)) return;
    months[key] = {
      ...months[key],
      month: key,
      actorDaily: { ...(months[key]?.actorDaily || {}), [normalizedActorId]: daily },
    };
    await chrome.storage.local.set({ [STORAGE_KEY]: months });
    scheduleRender();
  }

  function normalizeActorRunDaily(payload) {
    const source = payload?.dailyStats;
    if (!source || typeof source !== "object") return null;
    const daily = Object.entries(source)
      .filter(([date]) => /^\d{4}-\d{2}-\d{2}$/.test(date))
      .map(([date, stats]) => ({
        date,
        ABORTED: number(stats?.ABORTED),
        FAILED: number(stats?.FAILED),
        SUCCEEDED: number(stats?.SUCCEEDED),
        "TIMED-OUT": number(stats?.["TIMED-OUT"]),
        TOTAL: number(stats?.TOTAL),
        RESULTS: number(stats?.RESULTS),
      }))
      .sort((a, b) => a.date.localeCompare(b.date));
    return daily.length ? daily : null;
  }

  function normalizeSharedRuns(payload) {
    if (!payload || !Array.isArray(payload.data)) return null;
    const allowedStatuses = new Set(["SUCCEEDED", "FAILED", "ABORTED", "TIMED-OUT"]);
    const runs = payload.data.map((run) => {
      const id = String(run?.id || run?._id || "");
      const actorId = String(run?.actorId || run?.actId || "");
      const status = String(run?.status || "").toUpperCase();
      if (!id || !actorId || !allowedStatuses.has(status)) return null;
      return {
        id,
        actorId,
        status,
        startedAt: String(run?.startedAt || ""),
        finishedAt: String(run?.finishedAt || ""),
        buildNumber: String(run?.buildNumber || ""),
        exitCode: run?.exitCode === null || run?.exitCode === undefined ? null : number(run.exitCode),
        durationMillis: number(run?.durationMillis),
        runTimeSecs: number(run?.runTimeSecs),
        memoryMbytes: number(run?.memoryMbytes),
        memAvgBytes: number(run?.memAvgBytes),
        memMaxBytes: number(run?.memMaxBytes),
        cpuAvgUsage: number(run?.cpuAvgUsage),
        cpuMaxUsage: number(run?.cpuMaxUsage),
        computeUnits: number(run?.computeUnits),
        resultCount: number(run?.resultCount),
        isRunOfPayingUser: Boolean(run?.isRunOfPayingUser),
      };
    }).filter(Boolean).sort((a, b) => b.finishedAt.localeCompare(a.finishedAt));
    return {
      runs,
      matchingCount: number(payload?.matchingCount ?? runs.length),
      isCapped: Boolean(payload?.isCapped),
      scannedRuns: number(payload?.scannedRuns),
      scannedActors: number(payload?.scannedActors),
      failedActors: number(payload?.failedActors),
      loadedAt: new Date().toISOString(),
      querySignature: String(payload?.querySignature || "all"),
      runStatus: String(payload?.runStatus || "FAILED"),
    };
  }

  async function saveActorRunDaily(month, actorId, daily) {
    const key = String(month || "").slice(0, 7);
    if (!key || !actorId || !daily) return;
    months[key] = {
      ...months[key],
      month: key,
      actorRunDaily: { ...(months[key]?.actorRunDaily || {}), [actorId]: daily },
    };
    await chrome.storage.local.set({ [STORAGE_KEY]: months });
    scheduleRender();
  }

  function normalizeActorUserDaily(payload) {
    if (!payload || typeof payload !== "object" || Array.isArray(payload)) return null;
    const daily = Object.entries(payload)
      .filter(([date]) => /^\d{4}-\d{2}-\d{2}$/.test(date))
      .map(([date, stats]) => ({
        date,
        freeUsers: number(stats?.freeUsers),
        payingUsers: number(stats?.payingUsers),
        totalUsers: number(stats?.freeUsers) + number(stats?.payingUsers),
      }))
      .sort((a, b) => a.date.localeCompare(b.date));
    return daily.length ? daily : null;
  }

  async function saveActorUserDaily(month, actorId, daily) {
    const key = String(month || "").slice(0, 7);
    if (!key || !actorId || !daily) return;
    months[key] = {
      ...months[key],
      month: key,
      actorUserDaily: { ...(months[key]?.actorUserDaily || {}), [actorId]: daily },
    };
    await chrome.storage.local.set({ [STORAGE_KEY]: months });
    scheduleRender();
  }

  function normalizeActorMarketing(payload, actorId, error) {
    const available = Boolean(payload && typeof payload === "object");
    const normalizeTraffic = (items, directLabel = "Direct / unknown") => Array.isArray(items)
      ? items.map((item) => ({
        origin: String(item?.origin || directLabel),
        trafficPercent: Math.max(0, number(item?.trafficPercent)),
      })).filter((item) => item.trafficPercent > 0)
      : [];
    return {
      id: String(actorId || ""),
      available,
      monthStartAt: String(payload?.monthStartAt || ""),
      webPageViews: number(payload?.numUniqueWebPageViews),
      consolePageViews: number(payload?.numUniqueConsolePageViews),
      usersWithRun: number(payload?.numUniqueUsersWithRun),
      viewingUsers: number(payload?.numUniqueViewingUsers),
      topReferrers: normalizeTraffic(payload?.topReferrers),
      topCountries: normalizeTraffic(payload?.topCountryCodes, "Unknown"),
      error: String(error || ""),
      capturedAt: new Date().toISOString(),
    };
  }

  async function saveActorMarketing(month, actorId, marketing) {
    const key = String(month || "").slice(0, 7);
    if (!key || !actorId || !marketing) return;
    months[key] = {
      ...months[key],
      month: key,
      actorMarketing: { ...(months[key]?.actorMarketing || {}), [actorId]: marketing },
    };
    await chrome.storage.local.set({ [STORAGE_KEY]: months });
    scheduleRender();
  }

  function overviewForSelection(data) {
    if (selectedActorIds === null) return data;
    const selectedSeries = Object.entries(data?.actorDaily || {}).filter(([id]) => selectedActorIds.has(id));
    const byDate = new Map();
    for (const [, daily] of selectedSeries) {
      for (const day of daily) {
        const current = byDate.get(day.date) || { date: day.date, revenueUsd: 0, profitUsd: 0, costUsd: 0 };
        current.revenueUsd += number(day.revenueUsd);
        current.profitUsd += number(day.profitUsd);
        current.costUsd += number(day.costUsd);
        byDate.set(day.date, current);
      }
    }
    const daily = [...byDate.values()].sort((a, b) => a.date.localeCompare(b.date)).map((day) => ({
      ...day,
      margin: day.revenueUsd ? day.profitUsd / day.revenueUsd : 0,
    }));
    const total = financialTotal(daily);
    total.margin = total.revenueUsd ? total.profitUsd / total.revenueUsd : 0;
    return { ...data, daily, total };
  }

  function change(from, to) {
    if (!from) return null;
    return (to - from) / Math.abs(from);
  }

  function escapeHtml(value) {
    return String(value)
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;")
      .replaceAll('"', "&quot;")
      .replaceAll("'", "&#039;");
  }

  function linePath(values, width, height, minValue, maxValue) {
    if (!values.length) return "";
    const range = maxValue - minValue || 1;
    return values.map((value, index) => {
      const x = values.length === 1 ? width / 2 : (index / (values.length - 1)) * width;
      const y = height - ((value - minValue) / range) * height;
      return `${index ? "L" : "M"}${x.toFixed(1)},${y.toFixed(1)}`;
    }).join(" ");
  }

  function actorColor(actorId) {
    const value = String(actorId || "unknown-actor");
    let hash = 2166136261;
    for (let index = 0; index < value.length; index += 1) {
      hash ^= value.charCodeAt(index);
      hash = Math.imul(hash, 16777619);
    }
    const unsignedHash = hash >>> 0;
    const hue = unsignedHash % 360;
    const saturation = 62 + ((unsignedHash >>> 8) % 15);
    const lightness = 48 + ((unsignedHash >>> 16) % 9);
    return `hsl(${hue}, ${saturation}%, ${lightness}%)`;
  }

  const chartLegendPreviewLimit = 20;

  function chartLegendMarkup(series, chartKey) {
    const expanded = expandedChartLegends.has(chartKey);
    const displayed = expanded ? series : series.slice(0, chartLegendPreviewLimit);
    const items = displayed.map((item) => {
      const color = actorColor(item.id);
      if (chartKey === "earnings") return `<button type="button" class="ae-earnings-actor" data-ae-legend-actor="${escapeHtml(item.id)}" aria-pressed="${earningsSelection.has(item.id)}" title="${escapeHtml(item.name)}"><i style="background:${color}"></i>${escapeHtml(item.name)}</button>`;
      return `<span title="${escapeHtml(item.name)}" tabindex="0" data-ae-legend-actor="${escapeHtml(item.id)}" aria-label="Highlight ${escapeHtml(item.name)}"><i style="background:${color}"></i>${escapeHtml(item.name)}</span>`;
    }).join("");
    const toggle = series.length > chartLegendPreviewLimit
      ? `<button type="button" class="ae-legend-toggle" data-ae-legend-toggle="${escapeHtml(chartKey)}">${expanded ? `Show top ${chartLegendPreviewLimit}` : `Show all ${series.length} Actors`}</button>`
      : "";
    return `${items}${toggle}`;
  }

  function yearMonthKeys(year) {
    const current = localDateKey().slice(0, 7);
    return Array.from({ length: 12 }, (_, index) => `${year}-${String(index + 1).padStart(2, "0")}`)
      .filter((key) => key <= current);
  }

  function qualityData() {
    const actors = new Map();
    Object.entries(months).sort(([a], [b]) => a.localeCompare(b)).forEach(([, data]) => {
      (data.actorBreakdown?.actors || []).forEach((actor) => actors.set(actor.id, actor));
    });
    Object.values(actorQuality).forEach((actor) => {
      if (!actors.has(actor.id)) actors.set(actor.id, { ...actor, title: actor.title || actor.name || actor.id, name: actor.name || actor.id });
    });
    return { month: "current", yearly: timeframe === "year", actorBreakdown: { actors: [...actors.values()] } };
  }

  function requestQuality() {
    window.postMessage({ source: MESSAGE_SOURCE, type: "REQUEST_ACTOR_QUALITY", month: "current",
      actorIds: qualityData().actorBreakdown.actors.map((actor) => actor.id) }, window.location.origin);
  }

  function requestMarketing(data, { force = false } = {}) {
    const keys = data?.yearly ? yearMonthKeys(data.month.slice(0, 4)) : [data?.month];
    keys.filter(Boolean).forEach((key) => {
      const actors = months[key]?.actorBreakdown?.actors;
      if (!actors?.length || marketingLoadStatus[key]?.status === "loading") return;
      if (!force && actors.every((actor) => months[key]?.actorMarketing?.[actor.id])) return;
      if (!force && marketingLoadStatus[key]?.status === "waiting-request") return;
      marketingLoadStatus[key] = { status: "loading", completed: 0, total: actors.length };
      window.postMessage({ source: MESSAGE_SOURCE, type: "REQUEST_ACTOR_MARKETING", month: key,
        actorIds: actors.map((actor) => actor.id) }, window.location.origin);
    });
  }

  function yearlyMarketing(keys) {
    const byActor = {};
    for (const key of keys) {
      for (const [id, record] of Object.entries(months[key]?.actorMarketing || {})) {
        const item = byActor[id] ||= { id, available: false, webPageViews: 0, consolePageViews: 0,
          viewingUsers: 0, usersWithRun: 0, topReferrers: [], topCountries: [], error: "", records: [] };
        if (record.available) {
          item.available = true;
          for (const metric of ["webPageViews", "consolePageViews", "viewingUsers", "usersWithRun"]) item[metric] += number(record[metric]);
          item.records.push(record);
        } else item.error = record.error || "Some monthly data unavailable";
      }
    }
    for (const item of Object.values(byActor)) {
      for (const field of ["topReferrers", "topCountries"]) {
        const weights = new Map();
        let totalWeight = 0;
        for (const record of item.records) {
          const weight = record.webPageViews + record.consolePageViews;
          totalWeight += weight;
          for (const entry of record[field] || []) weights.set(entry.origin, number(weights.get(entry.origin)) + weight * entry.trafficPercent);
        }
        item[field] = [...weights].map(([origin, value]) => ({ origin, trafficPercent: totalWeight ? value / totalWeight : 0 }))
          .sort((a, b) => b.trafficPercent - a.trafficPercent);
      }
      delete item.records;
    }
    return byActor;
  }

  function yearlyData(year) {
    const actors = new Map();
    const actorDaily = {};
    const actorRunDaily = {};
    const actorUserDaily = {};
    const keys = yearMonthKeys(year);
    keys.forEach((key) => {
      (months[key]?.actorBreakdown?.actors || []).forEach((actor) => {
        const previous = actors.get(actor.id);
        const combined = { ...actor };
        for (const metric of ["revenueUsd", "profitUsd", "costUsd", "totalRuns", "successfulRuns", "failedRuns", "abortedRuns", "timedOutRuns", "results", "chargedResults", "freeUsers", "payingUsers"]) {
          combined[metric] = number(previous?.[metric]) + number(actor[metric]);
        }
        combined.successRate = combined.totalRuns ? combined.successfulRuns / combined.totalRuns : 0;
        combined.margin = combined.revenueUsd ? combined.profitUsd / combined.revenueUsd : 0;
        actors.set(actor.id, combined);
        (actorRunDaily[actor.id] ||= []).push({
          date: `${key}-01`, TOTAL: number(actor.totalRuns), SUCCEEDED: number(actor.successfulRuns),
          FAILED: number(actor.failedRuns), ABORTED: number(actor.abortedRuns),
          "TIMED-OUT": number(actor.timedOutRuns), RESULTS: number(actor.results),
        });
        (actorUserDaily[actor.id] ||= []).push({
          date: `${key}-01`, payingUsers: number(actor.payingUsers), freeUsers: number(actor.freeUsers),
          totalUsers: number(actor.payingUsers) + number(actor.freeUsers),
        });
        (actorDaily[actor.id] ||= []).push({
          date: `${key}-01`, revenueUsd: actor.revenueUsd, profitUsd: actor.profitUsd, costUsd: actor.costUsd,
        });
      });
    });
    return {
      month: `${year}-01`, yearly: true,
      dates: Array.from({ length: 12 }, (_, index) => `${year}-${String(index + 1).padStart(2, "0")}-01`),
      actorBreakdown: {
        actors: [...actors.values()].sort((a, b) => b.profitUsd - a.profitUsd),
        capturedAt: keys.map((key) => months[key]?.actorBreakdown?.capturedAt).filter(Boolean).sort().at(-1),
      }, actorDaily, actorRunDaily, actorUserDaily,
      actorMarketing: yearlyMarketing(keys),
    };
  }

  function loadYear(year) {
    yearlySelection = year;
    requestYearMonths(year);
  }

  function requestYearMonths(year, { missingOnly = false } = {}) {
    yearMonthKeys(year).forEach((key) => {
      if (monthLoadStatus[key]?.status === "loading") return;
      if (missingOnly && (months[key]?.actorBreakdown || monthLoadStatus[key]?.status === "error")) return;
      monthLoadStatus[key] = { status: "loading", message: "" };
      window.postMessage({ source: MESSAGE_SOURCE, type: "REQUEST_MONTH", month: `${key}-01`, purpose: "year" }, window.location.origin);
    });
  }

  function financialTotal(days) {
    const total = { revenueUsd: 0, profitUsd: 0, costUsd: 0 };
    for (const day of days) {
      total.revenueUsd += number(day.revenueUsd);
      total.profitUsd += number(day.profitUsd);
      total.costUsd += number(day.costUsd);
    }
    return total;
  }

  function rangeData() {
    const { start, end } = dateRange;
    const daily = [];
    const actorDaily = {};
    const actors = new Map();
    const missing = [];
    const missingActors = [];
    let key = start.slice(0, 7);
    while (key <= end.slice(0, 7)) {
      const inRange = (day) => day.date >= start && day.date <= end && day.date.startsWith(key);
      const data = months[key];
      if (!data?.daily?.length || !data.actorBreakdown) missing.push(key);
      daily.push(...(data?.daily || []).filter(inRange));
      for (const actor of data?.actorBreakdown?.actors || []) {
        actors.set(actor.id, actor);
        const days = data.actorDaily?.[actor.id];
        if (days) (actorDaily[actor.id] ||= []).push(...days.filter(inRange));
        else if (actor.revenueUsd || actor.costUsd || actor.profitUsd) {
          if (!missingActors.includes(key)) missingActors.push(key);
        }
      }
      key = offsetMonth(key, 1);
    }
    return { month: start.slice(0, 7), custom: true, daily, total: financialTotal(daily),
      actorDaily, actorBreakdown: { actors: [...actors.values()] }, missing, missingActors };
  }

  function requestRangeData() {
    const range = rangeData();
    rangeQueue = [...new Set([...range.missing, ...range.missingActors])].filter(key => key !== rangeRequest);
    loadNextRangeMonth();
  }

  function loadNextRangeMonth() {
    if (timeframe !== "range" || rangeRequest || !rangeQueue.length) return;
    rangeRequest = rangeQueue.shift();
    if (monthLoadStatus[rangeRequest]?.status === "loading") return;
    window.postMessage({ source: MESSAGE_SOURCE, type: "REQUEST_MONTH", purpose: "range",
      month: rangeRequest + "-01" }, window.location.origin);
  }

  function financialLedger(total) {
    return `<div class="ae-stat-ledger ae-stat-ledger-4">${[["Revenue", "revenueUsd"], ["Net profit", "profitUsd"], ["Costs", "costUsd"]]
      .map(([label, key]) => `<article><span>${label}</span><strong>${money(total[key])}</strong></article>`).join("")}
      <article><span>Profit margin</span><strong>${total.revenueUsd ? percent(total.profitUsd / total.revenueUsd) : "—"}</strong></article></div>`;
  }

  function stackedActorChart(data) {
    const actorDaily = data?.actorDaily || {};
    const actorInfo = new Map((data?.actorBreakdown?.actors || []).map((actor) => [actor.id, actor]));
    const series = Object.entries(actorDaily).filter(([id]) => actorInfo.has(id) && actorSelected(id)).map(([id, daily]) => ({
      id,
      name: actorInfo.get(id)?.title || actorInfo.get(id)?.name || id,
      daily,
      total: daily.reduce((sum, day) => sum + number(day[dailyMetric]), 0),
    })).sort((a, b) => b.total - a.total);
    if (!series.length) return null;

    const dates = data.dates || [...new Set(series.flatMap((item) => item.daily.map((day) => day.date)))].sort();
    const chartSeries = series;
    const values = new Map(series.map((item) => [item.id, new Map(item.daily.map((day) => [day.date, number(day[dailyMetric])]))]));
    const valueFor = (item, date) => item.grouped
      ? item.grouped.reduce((sum, child) => sum + number(values.get(child.id)?.get(date)), 0)
      : number(values.get(item.id)?.get(date));
    const totalsByDate = dates.map((date) => chartSeries.reduce((sum, item) => sum + valueFor(item, date), 0));
    const positiveTotals = dates.map((date) => series.reduce((sum, item) => sum + Math.max(0, valueFor(item, date)), 0));
    const negativeTotals = dates.map((date) => series.reduce((sum, item) => sum + Math.min(0, valueFor(item, date)), 0));
    const maxValue = Math.max(...positiveTotals, 1);
    const minValue = Math.min(...negativeTotals, 0);
    const valueRange = maxValue - minValue;
    const width = 760;
    const height = 260;
    const plotTop = 10;
    const plotHeight = 210;
    const yFor = (value) => plotTop + (maxValue - value) / valueRange * plotHeight;
    const slot = width / Math.max(dates.length, 1);
    const barWidth = Math.max(5, Math.min(30, slot * 0.68));

    const guides = [0, .25, .5, .75, 1].map((ratio) => {
      const value = minValue + valueRange * ratio;
      const y = yFor(value);
      return `<g><line x1="0" y1="${y}" x2="${width}" y2="${y}" class="ae-guide"/><text x="0" y="${y - 4}" class="ae-stack-tick">${escapeHtml(compactMoney(value))}</text></g>`;
    }).join("");

    const selectedSeries = chartSeries.filter(item => earningsSelection.has(item.id));
    const hasSelection = selectedSeries.length > 0;
    const bars = dates.map((date, dateIndex) => {
      const x = dateIndex * slot + (slot - barWidth) / 2;
      let positive = 0;
      let negative = 0;
      const contributorCount = series.filter((item) => number(values.get(item.id)?.get(date)) !== 0).length;
      const tooltipItems = chartSeries.map((item) => ({
        name: item.name,
        value: valueFor(item, date),
        color: actorColor(item.id),
      })).filter((item) => item.value !== 0).sort((a, b) => b.value - a.value);
      const dayTotal = tooltipItems.reduce((sum, item) => sum + item.value, 0);
      const valueLabelY = Math.max(plotTop + 7, yFor(positiveTotals[dateIndex]) - 3);
      const segments = chartSeries.map((item) => {
        const value = valueFor(item, date);
        if (value === 0) return "";
        const segmentHeight = (Math.abs(value) / valueRange) * plotHeight;
        const y = value > 0 ? yFor(positive + value) : yFor(negative);
        if (value > 0) positive += value;
        else negative += value;
        const color = actorColor(item.id);
        const highlight = hasSelection && (earningsSelection.has(item.id) ? "ae-stack-highlighted" : "ae-stack-dimmed");
        return `<rect x="${x.toFixed(2)}" y="${y.toFixed(2)}" width="${barWidth.toFixed(2)}" height="${Math.max(segmentHeight, .6).toFixed(2)}" fill="${color}" class="ae-stack-segment ${highlight || ""}" data-ae-stack-actor="${escapeHtml(item.id)}" data-ae-stack-day="${dateIndex}" data-ae-stack-display="${escapeHtml(compactMoney(value))}"></rect>`;
      }).join("");
      const selectedValue = selectedSeries.reduce((sum, item) => sum + valueFor(item, date), 0);
      const valueLabel = `<text x="${(x + barWidth / 2).toFixed(2)}" y="${valueLabelY.toFixed(2)}" text-anchor="middle" class="ae-stack-value-label ${hasSelection ? "ae-stack-highlighted" : ""}" data-ae-stack-value-label="${dateIndex}" aria-hidden="true">${hasSelection ? compactMoney(selectedValue) : ""}</text>`;
      const tooltipData = escapeHtml(JSON.stringify({
        kind: "money",
        monthly: Boolean(data.yearly),
        unavailable: Boolean(data.yearly && !months[date.slice(0, 7)]?.actorBreakdown),
        date,
        label: dailyMetric === "profitUsd" ? "Profit" : dailyMetric === "costUsd" ? "Cost" : "Revenue",
        total: dayTotal,
        items: tooltipItems,
        contributorCount,
      }));
      const hitArea = `<rect x="${(dateIndex * slot).toFixed(2)}" y="${plotTop}" width="${slot.toFixed(2)}" height="${plotHeight}" class="ae-bar-hit" data-ae-bar-tooltip="${tooltipData}"></rect>`;
      const showLabel = data.yearly || dateIndex === 0 || dateIndex === dates.length - 1 || dateIndex % Math.max(1, Math.ceil(dates.length / 7)) === 0;
      const label = showLabel ? `<text x="${(x + barWidth / 2).toFixed(2)}" y="244" text-anchor="middle" class="ae-stack-date">${escapeHtml(data.yearly ? new Date(`${date}T12:00:00`).toLocaleDateString("en-US", { month: "short" }) : data.custom ? date.slice(5) : date.slice(8))}</text>` : "";
      return `${segments}${valueLabel}${hitArea}${label}`;
    }).join("");

    const legend = chartLegendMarkup(series, "earnings");

    return {
      html: `<div class="ae-daily-chart-wrap${hasSelection ? " ae-stack-highlight-active" : ""}" ${hasSelection ? "data-ae-selected-bars" : ""}>
        <svg class="ae-stacked-chart" viewBox="0 0 ${width} ${height}" role="img" aria-label="${data.yearly ? "Monthly" : "Daily"} earnings by Actor">${guides}${bars}</svg>
        <div class="ae-stack-axis-title">${data.yearly ? "Month of year" : data.custom ? "Date" : "Day of month"}</div>
        <div class="ae-actor-legend">${legend}</div>
      </div>`,
      series,
      dates,
      totalsByDate,
    };
  }

  function dailyMixMarkup(data) {
    const chart = stackedActorChart(data);
    const yearly = Boolean(data?.yearly);
    const status = yearly || data.custom ? null : dailyLoadStatus[data?.month];
    const captured = Object.keys(data?.actorDaily || {}).length;
    const total = status?.total || data?.actorBreakdown?.actors?.filter((actor) => actor.revenueUsd || actor.costUsd || actor.profitUsd).length || 0;
    const progress = total ? Math.min(100, (captured / total) * 100) : 0;

    if (!chart) {
      const unsupported = status?.status === "unsupported";
      const waiting = status?.status === "waiting-request";
      return `<div class="ae-empty ae-empty-actors">
        <div class="ae-empty-icon">▥</div>
        <h2>${yearly ? "No yearly Actor data available" : unsupported ? "Daily Actor filtering unavailable" : waiting ? "Waiting for Apify’s daily request" : "Building the daily Actor chart"}</h2>
        <p>${yearly ? "Load the year to see monthly totals, or choose Actors with activity in this year." : unsupported ? "This Apify session did not accept actorIds on the profit-margin endpoint. The monthly Actor dashboards still work." : waiting ? "Reload the Monetization page or switch its month once. Loading starts when Apify requests profit-margin for the selected month." : "Keep this Apify Monetization page open while the extension securely loads each Actor’s daily series."}</p>
        ${status?.message ? `<small class="ae-status-error">${escapeHtml(status.message)}</small>` : ""}
      </div>`;
    }

    const metricLabel = dailyMetric === "profitUsd" ? "profit" : dailyMetric === "costUsd" ? "cost" : "revenue";
    const picked = chart.series.filter((actor) => earningsSelection.has(actor.id));
    const totalValue = chart.series.reduce((sum, item) => sum + item.total, 0);
    const topActor = chart.series[0];
    const topActorShare = totalValue ? topActor.total / totalValue : 0;
    const topThreeShare = totalValue ? chart.series.slice(0, 3).reduce((sum, item) => sum + item.total, 0) / totalValue : 0;
    const eligibleDates = chart.dates.map((date, index) => ({ date, index }))
      .filter(({ date }) => !yearly || months[date.slice(0, 7)]?.actorBreakdown);
    const peakIndex = eligibleDates.reduce((best, { index }) =>
      best < 0 || chart.totalsByDate[index] > chart.totalsByDate[best] ? index : best, -1);
    const peakDate = peakIndex >= 0 ? chart.dates[peakIndex] : "";
    const peakValue = peakIndex >= 0 ? chart.totalsByDate[peakIndex] : 0;
    const peakDateLabel = peakDate
      ? new Date(`${peakDate}T12:00:00`).toLocaleDateString("en-US", { month: "short", ...(yearly ? {} : { day: "numeric" }) })
      : "No activity";

    return `<div class="ae-daily-mix">
      <section class="ae-daily-stack-card">
        <div class="ae-card-heading ae-section-heading">
          <div><span>${yearly ? "Monthly" : "Daily"} earnings by Actor</span><small>Compare each Actor’s revenue, profit, or cost by ${yearly ? "month" : "day"}</small></div>
          <div class="ae-metric-toggle">
            <button type="button" data-ae-metric="revenueUsd" class="${dailyMetric === "revenueUsd" ? "ae-active" : ""}">Revenue</button>
            <button type="button" data-ae-metric="profitUsd" class="${dailyMetric === "profitUsd" ? "ae-active" : ""}">Profit</button>
            <button type="button" data-ae-metric="costUsd" class="${dailyMetric === "costUsd" ? "ae-active" : ""}">Cost</button>
          </div>
        </div>
        ${picked.length ? `<div class="ae-card-heading"><span>${picked.length} ${picked.length === 1 ? "Actor" : "Actors"} selected in chart</span><button type="button" class="ae-legend-toggle" data-ae-clear-legend>Clear selection</button></div>
          ${financialLedger(financialTotal(picked.flatMap((actor) => actor.daily)))}` : `<div class="ae-stat-ledger ae-stat-ledger-4">
          <article><span>Total ${escapeHtml(metricLabel)}</span><strong>${money(totalValue)}</strong><small>Across selected Actors</small></article>
          <article><span>Highest ${escapeHtml(metricLabel)}</span><strong>${money(topActor.total)}</strong><small title="${escapeHtml(topActor.name)}">${escapeHtml(topActor.name)} · ${percent(topActorShare)}</small></article>
          <article><span>Peak ${yearly ? "month" : "day"}</span><strong>${money(peakValue)}</strong><small>${escapeHtml(peakDateLabel)}</small></article>
          <article><span>Share from top 3 Actors</span><strong>${percent(topThreeShare)}</strong><small>Combined share of total ${escapeHtml(metricLabel)}</small></article>
        </div>`}
        ${chart.html}
        ${status?.status === "loading" ? `<div class="ae-load-progress"><i style="width:${progress.toFixed(1)}%"></i><span>Loaded ${captured} of ${total} Actors</span></div>` : ""}
      </section>
      <div class="ae-chart-note">Select Actors in the legend to see their combined finances above the chart.</div>
    </div>`;
  }

  const runMetricLabels = {
    ABORTED: "Aborted",
    FAILED: "Failed",
    SUCCEEDED: "Succeeded",
    "TIMED-OUT": "Timed out",
    TOTAL: "Total runs",
    RESULTS: "Results",
  };

  function stackedRunChart(data) {
    const actorRunDaily = data?.actorRunDaily || {};
    const actorInfo = new Map((data?.actorBreakdown?.actors || []).map((actor) => [actor.id, actor]));
    const allSeries = Object.entries(actorRunDaily).filter(([id]) => actorSelected(id)).map(([id, daily]) => ({
      id,
      name: actorInfo.get(id)?.title || actorInfo.get(id)?.name || id,
      daily,
      total: daily.reduce((sum, day) => sum + number(day[runMetric]), 0),
    }));
    const series = allSeries.filter((item) => item.total > 0).sort((a, b) => b.total - a.total);
    if (!series.length) return null;

    const dates = data.dates || [...new Set(allSeries.flatMap((item) => item.daily.map((day) => day.date)))].sort();
    const chartSeries = series;
    const values = new Map(series.map((item) => [item.id, new Map(item.daily.map((day) => [day.date, number(day[runMetric])]))]));
    const valueFor = (item, date) => item.grouped
      ? item.grouped.reduce((sum, child) => sum + number(values.get(child.id)?.get(date)), 0)
      : number(values.get(item.id)?.get(date));
    const totalsByDate = dates.map((date) => chartSeries.reduce((sum, item) => sum + valueFor(item, date), 0));
    const maxValue = Math.max(...totalsByDate, 1);
    const width = 760;
    const height = 260;
    const plotTop = 10;
    const plotHeight = 210;
    const slot = width / Math.max(dates.length, 1);
    const barWidth = Math.max(5, Math.min(30, slot * .68));

    const guides = [0, .25, .5, .75, 1].map((ratio) => {
      const y = plotTop + plotHeight - plotHeight * ratio;
      return `<g><line x1="0" y1="${y}" x2="${width}" y2="${y}" class="ae-guide"/><text x="0" y="${y - 4}" class="ae-stack-tick">${escapeHtml(compactInteger(maxValue * ratio))}</text></g>`;
    }).join("");
    const bars = dates.map((date, dateIndex) => {
      const x = dateIndex * slot + (slot - barWidth) / 2;
      let yBottom = plotTop + plotHeight;
      const contributorCount = series.filter((item) => number(values.get(item.id)?.get(date)) > 0).length;
      const tooltipItems = chartSeries.map((item) => ({
        name: item.name,
        value: valueFor(item, date),
        color: actorColor(item.id),
      })).filter((item) => item.value > 0).sort((a, b) => b.value - a.value);
      const dayTotal = tooltipItems.reduce((sum, item) => sum + item.value, 0);
      const valueLabelY = Math.max(plotTop + 7, plotTop + plotHeight - (dayTotal / maxValue) * plotHeight - 3);
      const segments = chartSeries.map((item) => {
        const value = valueFor(item, date);
        if (value <= 0) return "";
        const segmentHeight = (value / maxValue) * plotHeight;
        yBottom -= segmentHeight;
        const color = actorColor(item.id);
        return `<rect x="${x.toFixed(2)}" y="${yBottom.toFixed(2)}" width="${barWidth.toFixed(2)}" height="${Math.max(segmentHeight, .7).toFixed(2)}" fill="${color}" class="ae-stack-segment" data-ae-stack-actor="${escapeHtml(item.id)}" data-ae-stack-day="${dateIndex}" data-ae-stack-display="${escapeHtml(compactInteger(value))}"></rect>`;
      }).join("");
      const valueLabel = `<text x="${(x + barWidth / 2).toFixed(2)}" y="${valueLabelY.toFixed(2)}" text-anchor="middle" class="ae-stack-value-label" data-ae-stack-value-label="${dateIndex}" aria-hidden="true"></text>`;
      const tooltipData = escapeHtml(JSON.stringify({ kind: "integer", monthly: Boolean(data.yearly), unavailable: Boolean(data.yearly && !months[date.slice(0, 7)]?.actorBreakdown), date, label: runMetricLabels[runMetric], total: dayTotal, items: tooltipItems, contributorCount }));
      const hitArea = `<rect x="${(dateIndex * slot).toFixed(2)}" y="${plotTop}" width="${slot.toFixed(2)}" height="${plotHeight}" class="ae-bar-hit" data-ae-bar-tooltip="${tooltipData}"></rect>`;
      const showLabel = data.yearly || dateIndex === 0 || dateIndex === dates.length - 1 || dateIndex % Math.max(1, Math.ceil(dates.length / 7)) === 0;
      const label = showLabel ? `<text x="${(x + barWidth / 2).toFixed(2)}" y="244" text-anchor="middle" class="ae-stack-date">${escapeHtml(data.yearly ? new Date(`${date}T12:00:00`).toLocaleDateString("en-US", { month: "short" }) : date.slice(8))}</text>` : "";
      return `${segments}${valueLabel}${hitArea}${label}`;
    }).join("");
    const legend = chartLegendMarkup(series, "runs");

    return {
      html: `<div class="ae-daily-chart-wrap"><svg class="ae-stacked-chart" viewBox="0 0 ${width} ${height}" role="img" aria-label="${data.yearly ? "Monthly" : "Daily"} ${escapeHtml(runMetricLabels[runMetric])} by Actor">${guides}${bars}</svg><div class="ae-stack-axis-title">${data.yearly ? "Month of year" : "Day of month"}</div><div class="ae-actor-legend">${legend}</div></div>`,
      series,
      dates,
      totalsByDate,
    };
  }

  const inspectorStatusLabels = {
    FAILED: "Failed",
    "TIMED-OUT": "Timed out",
    ABORTED: "Aborted",
    SUCCEEDED: "Succeeded",
  };

  function formatRunDuration(run) {
    const seconds = number(run.runTimeSecs) || number(run.durationMillis) / 1000;
    if (seconds < 60) return `${seconds.toFixed(seconds < 10 ? 1 : 0)}s`;
    const minutes = Math.floor(seconds / 60);
    const remainder = Math.round(seconds % 60);
    return `${minutes}m ${remainder}s`;
  }

  function formatRunTimestamp(value) {
    const date = new Date(value);
    if (!Number.isFinite(date.getTime())) return "Unknown time";
    return date.toLocaleString(undefined, {
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });
  }

  function formatMemory(bytes) {
    return bytes > 0 ? `${(bytes / 1024 / 1024).toFixed(0)} MB` : "—";
  }

  function runDiagnosticSignals(run) {
    const signals = [];
    if (run.status === "TIMED-OUT") signals.push({ label: "Timeout", tone: "danger" });
    if (run.exitCode !== null && run.exitCode !== 0) signals.push({ label: `Exit ${integer(run.exitCode)}`, tone: "danger" });
    if (run.resultCount === 0) signals.push({ label: "No results", tone: "warning" });
    const allocatedBytes = number(run.memoryMbytes) * 1024 * 1024;
    if (allocatedBytes && number(run.memMaxBytes) / allocatedBytes >= .9) signals.push({ label: "Memory ≥90%", tone: "warning" });
    if (number(run.cpuMaxUsage) >= 95) signals.push({ label: "CPU peak", tone: "neutral" });
    return signals.slice(0, 3);
  }

  function runInspectorMarkup(data) {
    const key = data?.month;
    const selection = sharedRunsSelection(data);
    const activeCacheKey = sharedRunsCacheKey(key, selection.signature, runInspectorStatus);
    const payload = sharedRunsByMonth[activeCacheKey] || null;
    const status = sharedRunsLoadStatus[activeCacheKey] || null;
    const actorInfo = new Map((data?.actorBreakdown?.actors || []).map((actor) => [actor.id, actor]));
    const selected = (payload?.runs || []).filter((run) => actorSelected(run.actorId));
    const visibleRuns = selected;
    const actorsRepresented = new Set(visibleRuns.map((run) => run.actorId)).size;
    const averageDuration = visibleRuns.length
      ? visibleRuns.reduce((sum, run) => sum + (number(run.runTimeSecs) || number(run.durationMillis) / 1000), 0) / visibleRuns.length
      : 0;
    const loadedLabel = payload?.loadedAt ? `Updated ${formatRunTimestamp(payload.loadedAt)}` : `Newest ${inspectorStatusLabels[runInspectorStatus].toLowerCase()} runs`;

    const rows = visibleRuns.map((run) => {
      const actor = actorInfo.get(run.actorId);
      const actorName = actor?.title || actor?.name || run.actorId;
      const runUrl = `https://console.apify.com/actors/${encodeURIComponent(run.actorId)}/runs/${encodeURIComponent(run.id)}`;
      const memoryUse = run.memoryMbytes && run.memMaxBytes
        ? `${formatMemory(run.memMaxBytes)} / ${integer(run.memoryMbytes)} MB`
        : run.memoryMbytes ? `${integer(run.memoryMbytes)} MB allocated` : "—";
      const signals = runDiagnosticSignals(run);
      return `<tr>
        <td><div class="ae-run-actor"><strong title="${escapeHtml(actorName)}">${escapeHtml(actorName)}</strong><span>${escapeHtml(formatRunTimestamp(run.finishedAt || run.startedAt))}</span></div></td>
        <td><a class="ae-run-link" href="${escapeHtml(runUrl)}" target="_blank" rel="noopener noreferrer" title="Open run ${escapeHtml(run.id)} in Apify Console"><span>${escapeHtml(run.id)}</span><svg viewBox="0 0 16 16" aria-hidden="true"><path d="M6 3h7v7M13 3 6.5 9.5M11 9v3H3V4h3"/></svg></a></td>
        <td><strong>${escapeHtml(formatRunDuration(run))}</strong><span>${run.isRunOfPayingUser ? "Paying user" : "Free user"}</span></td>
        <td><strong>${escapeHtml(run.buildNumber || "—")}</strong><span>${run.exitCode === null ? "No exit code" : `Exit ${integer(run.exitCode)}`}</span></td>
        <td><strong>${integer(run.resultCount)}</strong><span>${number(run.computeUnits).toFixed(4)} CU</span></td>
        <td><strong>${escapeHtml(memoryUse)}</strong><span>${run.cpuMaxUsage ? `${number(run.cpuMaxUsage).toFixed(0)}% CPU peak` : "No CPU sample"}</span></td>
        <td><div class="ae-run-signals">${signals.length ? signals.map((signal) => `<span class="ae-run-signal ae-${signal.tone}">${escapeHtml(signal.label)}</span>`).join("") : '<span class="ae-run-signal ae-good">No obvious signal</span>'}</div></td>
      </tr>`;
    }).join("");

    return `<section class="ae-run-inspector">
      <div class="ae-card-heading ae-section-heading ae-run-inspector-heading">
        <div><span>Recent run inspector</span><small>One request per Actor · latest 200 runs sampled · ${escapeHtml(loadedLabel)}</small></div>
        <button type="button" data-ae-shared-runs-refresh ${status?.status === "loading" ? "disabled" : ""}>${status?.status === "loading" ? "Refreshing…" : "Refresh runs"}</button>
      </div>
      <div class="ae-run-inspector-tabs" role="tablist" aria-label="Filter recent runs by status">
        ${Object.entries(inspectorStatusLabels).map(([runStatus, label]) => {
          const tabKey = sharedRunsCacheKey(key, selection.signature, runStatus);
          const tabPayload = sharedRunsByMonth[tabKey];
          const tabStatus = sharedRunsLoadStatus[tabKey]?.status;
          const badge = tabPayload ? integer(tabPayload.matchingCount) : tabStatus === "loading" ? "…" : "—";
          return `<button type="button" role="tab" aria-selected="${runInspectorStatus === runStatus}" data-ae-inspector-status="${escapeHtml(runStatus)}" class="${runInspectorStatus === runStatus ? "ae-active" : ""}"><span>${escapeHtml(label)}</span><b>${escapeHtml(badge)}</b></button>`;
        }).join("")}
      </div>
      <div class="ae-run-inspector-summary ae-stat-ledger ae-stat-ledger-3">
        <article><span>${escapeHtml(inspectorStatusLabels[runInspectorStatus])} runs loaded</span><strong>${integer(visibleRuns.length)}</strong><small>${payload ? payload.isCapped ? `Newest ${integer(visibleRuns.length)} of ${integer(payload.matchingCount)} found in the sample` : `${integer(payload.matchingCount)} found in the recent sample` : "Waiting for this status"}</small></article>
        <article><span>Actors represented</span><strong>${integer(actorsRepresented)}</strong><small>Within this status window</small></article>
        <article><span>Average ${escapeHtml(inspectorStatusLabels[runInspectorStatus].toLowerCase())} duration</span><strong>${escapeHtml(formatRunDuration({ runTimeSecs: averageDuration }))}</strong><small>Within the current run filter</small></article>
      </div>
      ${status?.status === "loading" && !payload ? `<div class="ae-run-inspector-empty"><strong>Loading recent ${escapeHtml(inspectorStatusLabels[runInspectorStatus].toLowerCase())} runs…</strong><span>Fetching one latest-run sample for each selected Actor.</span></div>` : ""}
      ${status?.status === "error" && !payload ? `<div class="ae-run-inspector-empty"><strong>Recent runs could not be loaded</strong><span>${escapeHtml(status.message || "Reload Apify Console and try again.")}</span></div>` : ""}
      ${payload && !rows ? `<div class="ae-run-inspector-empty"><strong>No ${escapeHtml(inspectorStatusLabels[runInspectorStatus].toLowerCase())} runs in the latest feed</strong><span>Try another status, select more Actors, or refresh the feed.</span></div>` : ""}
      ${rows ? `<div class="ae-run-table-wrap"><table class="ae-run-table"><thead><tr><th>Actor / finished</th><th>Run</th><th>Duration / user</th><th>Build / exit</th><th>Results / usage</th><th>Resources</th><th>Signals</th></tr></thead><tbody>${rows}</tbody></table></div>` : ""}
      <div class="ae-run-inspector-note">The extension makes one request per selected Actor and classifies that Actor’s latest 200 runs locally across all four tabs.${payload ? ` This sample contains ${integer(payload.scannedRuns)} runs from ${integer(payload.scannedActors)} Actors${payload.failedActors ? `; ${integer(payload.failedActors)} Actor requests failed` : ""}.` : ""} The feed is live and independent of the month selected above. Signals highlight resource patterns for investigation; open the run to inspect its logs and input.</div>
    </section>`;
  }

  function dailyRunsMarkup(data) {
    const chart = stackedRunChart(data);
    const status = data?.yearly ? null : runLoadStatus[data?.month];
    const captured = Object.keys(data?.actorRunDaily || {}).length;
    const totalActors = status?.total || data?.actorBreakdown?.actors?.length || 0;
    const progress = totalActors ? Math.min(100, (captured / totalActors) * 100) : 0;
    const unsupported = status?.status === "unsupported";
    const totalValue = chart?.series.reduce((sum, item) => sum + item.total, 0) || 0;
    const peakIndex = chart ? chart.totalsByDate.indexOf(Math.max(...chart.totalsByDate)) : -1;
    const peakDate = peakIndex >= 0 ? chart.dates[peakIndex] : null;
    const peakValue = peakIndex >= 0 ? chart.totalsByDate[peakIndex] : 0;

    return `<div class="ae-daily-runs">
      <section class="ae-daily-stack-card">
        <div class="ae-card-heading ae-section-heading ae-run-heading">
          <div><span>${data.yearly ? "Monthly" : "Daily"} run activity by Actor</span><small>Compare run outcomes and result volume by ${data.yearly ? "month" : "day"}</small></div>
          <div class="ae-run-metric-toggle">
            ${Object.entries(runMetricLabels).map(([key, label]) => `<button type="button" data-ae-run-metric="${escapeHtml(key)}" class="${runMetric === key ? "ae-active" : ""}">${escapeHtml(label)}</button>`).join("")}
          </div>
        </div>
        <div class="ae-run-summary ae-stat-ledger ae-stat-ledger-3">
          <article><span>${escapeHtml(runMetricLabels[runMetric])}</span><strong>${integer(totalValue)}</strong><small>Across loaded Actors</small></article>
          <article><span>Active Actors</span><strong>${integer(chart?.series.length || 0)}</strong><small>Actors reporting this metric</small></article>
          <article><span>Peak ${data.yearly ? "month" : "day"}</span><strong>${integer(peakValue)}</strong><small>${escapeHtml(peakDate ? data.yearly ? new Date(`${peakDate}T12:00:00`).toLocaleDateString("en-US", { month: "long" }) : peakDate : "No activity")}</small></article>
        </div>
        ${chart ? chart.html : `<div class="ae-run-empty"><strong>${unsupported ? "Daily run statistics unavailable" : status?.status === "waiting-request" ? "Waiting for Apify analytics" : `No ${escapeHtml(runMetricLabels[runMetric].toLowerCase())} recorded`}</strong><span>${unsupported ? escapeHtml(status?.message || "The endpoint request failed.") : status?.status === "waiting-request" ? "Reload the Monetization page or switch its month once." : status?.status === "loading" ? "Actor data is still loading." : "Choose another metric to inspect activity."}</span></div>`}
        ${status?.status === "loading" ? `<div class="ae-load-progress"><i style="width:${progress.toFixed(1)}%"></i><span>Loaded ${captured} of ${totalActors} Actors</span></div>` : ""}
      </section>
      ${data.yearly ? "" : runInspectorMarkup(data)}
    </div>`;
  }

  const userMetricLabels = {
    payingUsers: "Paying users",
    freeUsers: "Free users",
    totalUsers: "Total users",
  };

  function stackedUserChart(data) {
    const actorUserDaily = data?.actorUserDaily || {};
    const actorInfo = new Map((data?.actorBreakdown?.actors || []).map((actor) => [actor.id, actor]));
    const allSeries = Object.entries(actorUserDaily).filter(([id]) => actorSelected(id)).map(([id, daily]) => {
      const visibleDaily = data.yearly ? daily : daily.filter((day) => dateIsVisibleForMonth(day.date, data?.month));
      return {
        id,
        name: actorInfo.get(id)?.title || actorInfo.get(id)?.name || id,
        daily: visibleDaily,
        total: visibleDaily.reduce((sum, day) => sum + number(day[userMetric]), 0),
      };
    });
    const series = allSeries.filter((item) => item.total > 0).sort((a, b) => b.total - a.total);
    if (!series.length) return null;

    const dates = data.dates || [...new Set(allSeries.flatMap((item) => item.daily.map((day) => day.date)))].sort();
    const chartSeries = series;
    const values = new Map(series.map((item) => [item.id, new Map(item.daily.map((day) => [day.date, number(day[userMetric])]))]));
    const valueFor = (item, date) => item.grouped
      ? item.grouped.reduce((sum, child) => sum + number(values.get(child.id)?.get(date)), 0)
      : number(values.get(item.id)?.get(date));
    const totalsByDate = dates.map((date) => chartSeries.reduce((sum, item) => sum + valueFor(item, date), 0));
    const maxValue = Math.max(...totalsByDate, 1);
    const width = 760;
    const height = 260;
    const plotTop = 10;
    const plotHeight = 210;
    const slot = width / Math.max(dates.length, 1);
    const barWidth = Math.max(5, Math.min(30, slot * .68));
    const guides = [0, .25, .5, .75, 1].map((ratio) => {
      const y = plotTop + plotHeight - plotHeight * ratio;
      return `<g><line x1="0" y1="${y}" x2="${width}" y2="${y}" class="ae-guide"/><text x="0" y="${y - 4}" class="ae-stack-tick">${escapeHtml(compactInteger(maxValue * ratio))}</text></g>`;
    }).join("");
    const bars = dates.map((date, dateIndex) => {
      const x = dateIndex * slot + (slot - barWidth) / 2;
      let yBottom = plotTop + plotHeight;
      const contributorCount = series.filter((item) => number(values.get(item.id)?.get(date)) > 0).length;
      const tooltipItems = chartSeries.map((item) => ({
        name: item.name,
        value: valueFor(item, date),
        color: actorColor(item.id),
      })).filter((item) => item.value > 0).sort((a, b) => b.value - a.value);
      const dayTotal = tooltipItems.reduce((sum, item) => sum + item.value, 0);
      const valueLabelY = Math.max(plotTop + 7, plotTop + plotHeight - (dayTotal / maxValue) * plotHeight - 3);
      const segments = chartSeries.map((item) => {
        const value = valueFor(item, date);
        if (value <= 0) return "";
        const segmentHeight = (value / maxValue) * plotHeight;
        yBottom -= segmentHeight;
        const color = actorColor(item.id);
        return `<rect x="${x.toFixed(2)}" y="${yBottom.toFixed(2)}" width="${barWidth.toFixed(2)}" height="${Math.max(segmentHeight, .7).toFixed(2)}" fill="${color}" class="ae-stack-segment" data-ae-stack-actor="${escapeHtml(item.id)}" data-ae-stack-day="${dateIndex}" data-ae-stack-display="${escapeHtml(compactInteger(value))}"></rect>`;
      }).join("");
      const valueLabel = `<text x="${(x + barWidth / 2).toFixed(2)}" y="${valueLabelY.toFixed(2)}" text-anchor="middle" class="ae-stack-value-label" data-ae-stack-value-label="${dateIndex}" aria-hidden="true"></text>`;
      const tooltipData = escapeHtml(JSON.stringify({ kind: "integer", monthly: Boolean(data.yearly), unavailable: Boolean(data.yearly && !months[date.slice(0, 7)]?.actorBreakdown), date, label: userMetricLabels[userMetric], total: dayTotal, items: tooltipItems, contributorCount }));
      const hitArea = `<rect x="${(dateIndex * slot).toFixed(2)}" y="${plotTop}" width="${slot.toFixed(2)}" height="${plotHeight}" class="ae-bar-hit" data-ae-bar-tooltip="${tooltipData}"></rect>`;
      const showLabel = data.yearly || dateIndex === 0 || dateIndex === dates.length - 1 || dateIndex % Math.max(1, Math.ceil(dates.length / 7)) === 0;
      const label = showLabel ? `<text x="${(x + barWidth / 2).toFixed(2)}" y="244" text-anchor="middle" class="ae-stack-date">${escapeHtml(data.yearly ? new Date(`${date}T12:00:00`).toLocaleDateString("en-US", { month: "short" }) : date.slice(8))}</text>` : "";
      return `${segments}${valueLabel}${hitArea}${label}`;
    }).join("");
    const legend = chartLegendMarkup(series, "users");
    return {
      html: `<div class="ae-daily-chart-wrap"><svg class="ae-stacked-chart" viewBox="0 0 ${width} ${height}" role="img" aria-label="${data.yearly ? "Monthly" : "Daily"} ${escapeHtml(userMetricLabels[userMetric])} by Actor">${guides}${bars}</svg><div class="ae-stack-axis-title">${data.yearly ? "Month of year" : "Day of month"}</div><div class="ae-actor-legend">${legend}</div></div>`,
      series,
      dates,
      totalsByDate,
    };
  }

  function dailyUsersMarkup(data) {
    const chart = stackedUserChart(data);
    const status = data?.yearly ? null : userLoadStatus[data?.month];
    const captured = Object.keys(data?.actorUserDaily || {}).length;
    const totalActors = status?.total || data?.actorBreakdown?.actors?.length || 0;
    const progress = totalActors ? Math.min(100, (captured / totalActors) * 100) : 0;
    const selectedUserSeries = Object.entries(data?.actorUserDaily || {})
      .filter(([id]) => actorSelected(id))
      .map(([id, daily]) => [id, data.yearly ? daily : daily.filter((day) => dateIsVisibleForMonth(day.date, data?.month))]);
    const payingTotal = selectedUserSeries.reduce((sum, [, daily]) => sum + daily.reduce((inner, day) => inner + day.payingUsers, 0), 0);
    const freeTotal = selectedUserSeries.reduce((sum, [, daily]) => sum + daily.reduce((inner, day) => inner + day.freeUsers, 0), 0);
    const payingShare = payingTotal + freeTotal ? payingTotal / (payingTotal + freeTotal) : 0;
    const userOccurrenceTotal = payingTotal + freeTotal;
    const unsupported = status?.status === "unsupported";
    const coverage = !data.yearly && chart?.dates?.at(-1)
      ? ` · through ${new Date(`${chart.dates.at(-1)}T12:00:00`).toLocaleDateString(undefined, { month: "short", day: "numeric" })}`
      : "";

    return `<div class="ae-daily-users">
      <section class="ae-daily-stack-card">
        <div class="ae-card-heading ae-section-heading ae-run-heading">
          <div><span>${data.yearly ? "Monthly" : "Daily"} user activity by Actor</span><small>${data.yearly ? "Monthly Actor-user counts; totals sum months. The same person may appear in multiple months and Actors." : `Actor-user occurrences${escapeHtml(coverage)} · the same person may appear under multiple Actors`}</small></div>
          <div class="ae-user-metric-toggle">
            ${Object.entries(userMetricLabels).map(([key, label]) => `<button type="button" data-ae-user-metric="${key}" class="${userMetric === key ? "ae-active" : ""}">${escapeHtml(label)}</button>`).join("")}
          </div>
        </div>
        <div class="ae-run-summary ae-stat-ledger ae-stat-ledger-4">
          <article><span>Total user activity</span><strong>${integer(userOccurrenceTotal)}</strong><small>Actor-user occurrences</small></article>
          <article><span>Paying users</span><strong>${integer(payingTotal)}</strong><small>Occurrences across selected Actors</small></article>
          <article><span>Free users</span><strong>${integer(freeTotal)}</strong><small>Occurrences across selected Actors</small></article>
          <article><span>Paying share</span><strong>${percent(payingShare)}</strong><small>Paying ÷ total activity</small></article>
        </div>
        ${chart ? chart.html : `<div class="ae-run-empty"><strong>${unsupported ? "Daily user statistics unavailable" : status?.status === "waiting-request" ? "Waiting for Apify analytics" : `No ${escapeHtml(userMetricLabels[userMetric].toLowerCase())} recorded`}</strong><span>${unsupported ? escapeHtml(status?.message || "The endpoint request failed.") : status?.status === "loading" ? "Actor data is still loading." : "Choose another user metric to inspect."}</span></div>`}
        ${status?.status === "loading" ? `<div class="ae-load-progress"><i style="width:${progress.toFixed(1)}%"></i><span>Loaded ${captured} of ${totalActors} Actors</span></div>` : ""}
      </section>
    </div>`;
  }

  function actorQualityMarkup(data) {
    const actors = selectedActors(data);
    const status = qualityLoadStatus[data?.month];
    if (!actors.length) {
      return `<div class="ae-empty ae-empty-actors"><div class="ae-empty-icon">◇</div><h2>No Actors selected</h2><p>Choose one or more Actors to inspect their quality signals.</p></div>`;
    }

    const loaded = actors.map((actor) => actorQuality[actor.id]).filter(Boolean);
    const scored = loaded.filter((item) => item.hasQualityScore);
    const averageQuality = scored.length ? scored.reduce((sum, item) => sum + item.quality, 0) / scored.length : 0;
    const strongActors = scored.filter((item) => item.quality >= .8).length;
    const actionItems = loaded.reduce((sum, item) => sum + item.improvements.length, 0);
    const bestPercentile = scored.length ? Math.max(...scored.map((item) => item.qualityPercentile)) : 0;
    const progress = actors.length ? Math.min(100, (loaded.length / actors.length) * 100) : 0;
    const sorted = [...actors].sort((a, b) => {
      const left = actorQuality[a.id];
      const right = actorQuality[b.id];
      if (left && !right) return -1;
      if (!left && right) return 1;
      if (left?.hasQualityScore && !right?.hasQualityScore) return -1;
      if (!left?.hasQualityScore && right?.hasQualityScore) return 1;
      return number(right?.quality) - number(left?.quality) || a.title.localeCompare(b.title);
    });
    const dateLabel = (value) => value
      ? new Date(value).toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" })
      : "—";
    const check = (label, passed) => `<span class="ae-quality-check ${passed ? "ae-pass" : "ae-missing"}"><i>${passed ? "✓" : "×"}</i>${escapeHtml(label)}</span>`;

    const rows = sorted.map((actor) => {
      const quality = actorQuality[actor.id];
      const expanded = expandedQualityActorIds.has(actor.id);
      const picture = quality?.pictureUrl || actor.pictureUrl;
      const title = quality?.title || actor.title;
      const name = quality?.name || actor.name;
      const qualityTone = !quality?.hasQualityScore ? "" : quality.quality >= .8 ? "ae-quality-good" : quality.quality >= .6 ? "ae-quality-medium" : "ae-quality-low";
      const qualityValue = quality?.hasQualityScore ? `${(quality.quality * 100).toFixed(1)}` : "—";
      const rating = quality?.reviewCount ? `${quality.reviewRating.toFixed(1)}` : "—";
      const details = quality && expanded ? `<div class="ae-quality-details">
        <div class="ae-quality-checks">
          ${check("Input schema", quality.hasInputSchema)}
          ${check("Output schema", quality.hasOutputSchema)}
          ${check("README", quality.hasReadme)}
          <span class="ae-quality-category">${quality.isPublic ? "public" : "private"}</span>
          <span class="ae-quality-category">${escapeHtml(quality.pricingModel.replaceAll("_", " ").toLowerCase())}</span>
          ${quality.memoryMbytes ? `<span class="ae-quality-category">${integer(quality.memoryMbytes)} MB memory</span>` : ""}
          ${quality.timeoutSecs ? `<span class="ae-quality-category">${integer(quality.timeoutSecs)}s timeout</span>` : ""}
          ${quality.isDeprecated ? '<span class="ae-quality-category ae-quality-category-alert">deprecated</span>' : ""}
          ${quality.categories.map((category) => `<span class="ae-quality-category">${escapeHtml(category.replaceAll("_", " ").toLowerCase())}</span>`).join("")}
        </div>
        ${quality.description ? `<p class="ae-quality-description">${escapeHtml(quality.description)}</p>` : ""}
        <div class="ae-quality-detail-grid">
          <section class="ae-quality-fact-section">
            <header><div><strong>Adoption &amp; delivery</strong><small>Lifetime scale and recent usage</small></div></header>
            <div class="ae-quality-fact-row"><span>Total runs</span><div><strong>${integer(quality.totalRuns)}</strong><small>${integer(quality.runs30Days.total)} in the last 30 days</small></div></div>
            <div class="ae-quality-fact-row"><span>Active users</span><div><strong>${integer(quality.users7Days)} / ${integer(quality.users30Days)} / ${integer(quality.users90Days)}</strong><small>7 / 30 / 90 days · ${integer(quality.totalUsers)} lifetime</small></div></div>
            <div class="ae-quality-fact-row"><span>Build history</span><div><strong>${integer(quality.totalBuilds)} builds</strong><small>Created ${escapeHtml(dateLabel(quality.createdAt))}</small></div></div>
          </section>
          <section class="ae-quality-fact-section">
            <header><div><strong>Operations</strong><small>Freshness, reliability, and support</small></div></header>
            <div class="ae-quality-fact-row"><span>Last activity</span><div><strong>${escapeHtml(dateLabel(quality.lastRunStartedAt))}</strong><small>Published ${escapeHtml(dateLabel(quality.firstPublishedAt))}</small></div></div>
            <div class="ae-quality-fact-row"><span>30-day issues</span><div><strong>${integer(quality.runs30Days.failed)} failed</strong><small>${integer(quality.runs30Days.aborted)} aborted · ${integer(quality.runs30Days.timedOut)} timed out</small></div></div>
            <div class="ae-quality-fact-row"><span>Issue response</span><div><strong>${quality.issueResponseTimeDays == null ? "—" : `${quality.issueResponseTimeDays.toFixed(1)}d`}</strong><small>${quality.errors.length ? `${quality.errors.length} source request unavailable` : "All quality sources loaded"}</small></div></div>
          </section>
        </div>
        <div class="ae-quality-feedback-grid">
          <section>
            <div class="ae-quality-feedback-title"><span class="ae-quality-feedback-icon ae-praise">↑</span><div><strong>Praises</strong><small>${quality.praises.length} strengths recognized</small></div></div>
            <div class="ae-quality-feedback-list">${quality.praises.map((item) => `<article class="ae-quality-feedback-item"><div><strong>${escapeHtml(item.title)}</strong><span>${(item.percentile * 100).toFixed(1)}th percentile</span></div><p>${escapeHtml(item.description)}</p></article>`).join("") || '<div class="ae-quality-feedback-empty">No praise signals reported yet.</div>'}</div>
          </section>
          <section>
            <div class="ae-quality-feedback-title"><span class="ae-quality-feedback-icon ae-improve">!</span><div><strong>Improvements</strong><small>${quality.improvements.length} recommended actions</small></div></div>
            <div class="ae-quality-feedback-list">${quality.improvements.map((item) => `<article class="ae-quality-feedback-item"><div><strong>${escapeHtml(item.title)}</strong>${item.link ? `<a href="${escapeHtml(item.link)}" target="_blank" rel="noopener noreferrer">Guide ↗</a>` : ""}</div><p>${escapeHtml(item.description)}</p></article>`).join("") || '<div class="ae-quality-feedback-empty">No improvement actions reported.</div>'}</div>
          </section>
        </div>
      </div>` : "";

      return `<article class="ae-quality-row ${expanded ? "ae-expanded" : ""}">
        <button type="button" class="ae-quality-row-main" data-ae-quality-toggle="${escapeHtml(actor.id)}" aria-expanded="${expanded}" ${quality ? "" : "disabled"}>
          <div class="ae-quality-identity">
            <div class="ae-actor-avatar">${picture ? `<img src="${escapeHtml(picture)}" alt="" loading="lazy" referrerpolicy="no-referrer"/>` : `<span>${escapeHtml(title.slice(0, 2).toUpperCase())}</span>`}</div>
            <div><strong>${escapeHtml(title)}</strong><span>${escapeHtml(name)}</span></div>
          </div>
          <div class="ae-quality-metric ${qualityTone}"><strong>${qualityValue}</strong><span>${quality?.hasQualityScore ? `${(quality.qualityPercentile * 100).toFixed(1)}th percentile` : quality ? "Score unavailable" : status?.status === "loading" ? "Loading…" : "Not loaded"}</span></div>
          <div class="ae-quality-metric"><strong>${quality ? percent(quality.runSuccessRate) : "—"}</strong><span>success rate</span></div>
          <div class="ae-quality-metric"><strong>${quality ? integer(quality.totalUsers) : "—"}</strong><span>users</span></div>
          <div class="ae-quality-metric"><strong>${rating}</strong><span>${quality ? `${integer(quality.reviewCount)} reviews` : "rating"}</span></div>
          <div class="ae-quality-metric"><strong>${quality ? integer(quality.bookmarks) : "—"}</strong><span>bookmarks</span></div>
          <span class="ae-quality-chevron">⌄</span>
        </button>
        ${details}
      </article>`;
    }).join("");

    return `<div class="ae-quality-dashboard">
      <div class="ae-quality-summary ae-stat-ledger ae-stat-ledger-4">
        <article><span>Average quality</span><strong>${scored.length ? `${(averageQuality * 100).toFixed(1)}` : "—"}</strong><small>Across ${scored.length} scored Actors</small></article>
        <article><span>Actors above 80</span><strong>${integer(strongActors)}</strong><small>Quality score of 80 or higher</small></article>
        <article><span>Best percentile</span><strong>${scored.length ? `${(bestPercentile * 100).toFixed(1)}th` : "—"}</strong><small>Portfolio high point</small></article>
        <article><span>Action items</span><strong>${integer(actionItems)}</strong><small>Recommended improvements</small></article>
      </div>
      <section class="ae-quality-list-card">
        <div class="ae-card-heading ae-quality-heading">
          <div><span>Actor quality details</span><small>Store readiness, reliability, adoption, and user feedback</small></div>
          <button type="button" data-ae-quality-refresh>${status?.status === "loading" ? `Loading ${status.completed}/${status.total}` : loaded.length ? "Refresh quality" : "Load quality"}</button>
        </div>
        <div class="ae-quality-list-head"><span>Actor</span><span>Quality</span><span>Success</span><span>Users</span><span>Rating</span><span>Saved</span><span></span></div>
        <div class="ae-quality-list">${rows}</div>
        ${status?.status === "waiting-request" ? `<div class="ae-quality-notice">${escapeHtml(status.message || "Waiting for authenticated Apify data.")}</div>` : ""}
        ${status?.status === "loading" ? `<div class="ae-load-progress"><i style="width:${progress.toFixed(1)}%"></i><span>Loaded ${loaded.length} of ${actors.length} Actors</span></div>` : ""}
      </section>
    </div>`;
  }

  function actorMarketingMarkup(data) {
    const actors = selectedActors(data);
    const marketingByActor = data?.actorMarketing || {};
    const keys = data?.yearly ? yearMonthKeys(data.month.slice(0, 4)) : [data?.month];
    const expected = keys.flatMap((key) => (months[key]?.actorBreakdown?.actors || [])
      .filter((actor) => actorSelected(actor.id)).map((actor) => months[key]?.actorMarketing?.[actor.id]));
    const monthlyStatuses = keys.map((key) => marketingLoadStatus[key]);
    const status = data?.yearly ? {
      status: monthlyStatuses.some((item) => item?.status === "loading") ? "loading"
        : monthlyStatuses.some((item) => item?.status === "waiting-request") ? "waiting-request" : "complete",
      completed: expected.filter(Boolean).length, total: expected.length,
      failed: expected.filter((item) => item && !item.available).length,
    } : marketingLoadStatus[data?.month];
    if (!actors.length) {
      return `<div class="ae-empty ae-empty-actors"><div class="ae-empty-icon">◎</div><h2>No Actors selected</h2><p>Choose one or more Actors to inspect acquisition performance.</p></div>`;
    }

    const tracked = actors.map((actor) => marketingByActor[actor.id]).filter(Boolean);
    const available = tracked.filter((item) => item.available);
    const totals = available.reduce((sum, item) => ({
      webPageViews: sum.webPageViews + item.webPageViews,
      consolePageViews: sum.consolePageViews + item.consolePageViews,
      viewingUsers: sum.viewingUsers + item.viewingUsers,
      usersWithRun: sum.usersWithRun + item.usersWithRun,
    }), { webPageViews: 0, consolePageViews: 0, viewingUsers: 0, usersWithRun: 0 });
    const runViewSignal = totals.viewingUsers ? totals.usersWithRun / totals.viewingUsers : 0;
    const progress = status?.status === "loading" && status.total
      ? Math.min(100, status.completed / status.total * 100)
      : actors.length ? Math.min(100, tracked.length / actors.length * 100) : 0;

    const weightedTraffic = (field) => {
      const weights = new Map();
      for (const actor of available) {
        const weight = Math.max(1, actor.webPageViews + actor.consolePageViews);
        for (const item of actor[field]) weights.set(item.origin, number(weights.get(item.origin)) + weight * item.trafficPercent);
      }
      const totalWeight = [...weights.values()].reduce((sum, value) => sum + value, 0);
      return [...weights.entries()]
        .map(([origin, value]) => ({ origin, percent: totalWeight ? value / totalWeight * 100 : 0 }))
        .sort((a, b) => b.percent - a.percent)
        .slice(0, 8);
    };
    const referrers = weightedTraffic("topReferrers");
    const countries = weightedTraffic("topCountries");
    const trafficBars = (items, kind) => items.map((item, index) => `<div class="ae-acquisition-bar-row">
      <div><span class="ae-acquisition-rank">${index + 1}</span><strong>${escapeHtml(item.origin)}</strong></div>
      <div class="ae-acquisition-track"><i style="width:${Math.max(1, item.percent).toFixed(1)}%"></i></div>
      <span>${item.percent.toFixed(1)}%</span>
    </div>`).join("") || `<div class="ae-acquisition-empty">No ${escapeHtml(kind)} data reported.</div>`;

    const sorted = [...actors].sort((a, b) => {
      const left = marketingByActor[a.id];
      const right = marketingByActor[b.id];
      if (left?.available && !right?.available) return -1;
      if (!left?.available && right?.available) return 1;
      return number(right?.usersWithRun) - number(left?.usersWithRun) || number(right?.webPageViews) - number(left?.webPageViews) || a.title.localeCompare(b.title);
    });
    const detailTraffic = (items, emptyLabel) => items.map((item) => `<div class="ae-acquisition-detail-row"><strong>${escapeHtml(item.origin)}</strong><div><i style="width:${Math.min(100, item.trafficPercent).toFixed(1)}%"></i></div><span>${item.trafficPercent.toFixed(0)}%</span></div>`).join("") || `<div class="ae-acquisition-empty">${escapeHtml(emptyLabel)}</div>`;
    const rows = sorted.map((actor) => {
      const item = marketingByActor[actor.id];
      const expanded = expandedMarketingActorIds.has(actor.id);
      const signal = item?.viewingUsers ? item.usersWithRun / item.viewingUsers : 0;
      const details = item?.available && expanded ? `<div class="ae-acquisition-details">
        <div class="ae-acquisition-detail-panel"><div class="ae-acquisition-detail-title"><strong>Traffic sources</strong><span>Reported share for this Actor</span></div>${detailTraffic(item.topReferrers, "No referrer data reported.")}</div>
        <div class="ae-acquisition-detail-panel"><div class="ae-acquisition-detail-title"><strong>Audience countries</strong><span>Reported share for this Actor</span></div>${detailTraffic(item.topCountries, "No country data reported.")}</div>
      </div>` : "";
      return `<article class="ae-acquisition-row ${expanded ? "ae-expanded" : ""}">
        <button type="button" class="ae-acquisition-row-main" data-ae-marketing-toggle="${escapeHtml(actor.id)}" aria-expanded="${expanded}" ${item?.available ? "" : "disabled"}>
          <div class="ae-quality-identity">
            <div class="ae-actor-avatar">${actor.pictureUrl ? `<img src="${escapeHtml(actor.pictureUrl)}" alt="" loading="lazy" referrerpolicy="no-referrer"/>` : `<span>${escapeHtml(actor.title.slice(0, 2).toUpperCase())}</span>`}</div>
            <div><strong>${escapeHtml(actor.title)}</strong><span>${escapeHtml(actor.name)}</span></div>
          </div>
          <div class="ae-acquisition-metric"><strong>${item?.available ? integer(item.webPageViews) : "—"}</strong><span>Store views</span></div>
          <div class="ae-acquisition-metric"><strong>${item?.available ? integer(item.consolePageViews) : "—"}</strong><span>Console views</span></div>
          <div class="ae-acquisition-metric"><strong>${item?.available ? integer(item.viewingUsers) : "—"}</strong><span>Viewing users</span></div>
          <div class="ae-acquisition-metric ae-acquisition-runs"><strong>${item?.available ? integer(item.usersWithRun) : "—"}</strong><span>Users with run</span></div>
          <div class="ae-acquisition-metric"><strong>${item?.available && item.viewingUsers ? percent(signal) : "—"}</strong><span>${item?.error ? "Unavailable" : item ? "Run-to-view ratio" : status?.status === "loading" ? "Loading…" : "Not loaded"}</span></div>
          <span class="ae-quality-chevron">⌄</span>
        </button>
        ${details}
      </article>`;
    }).join("");

    return `<div class="ae-acquisition-dashboard">
      ${data.yearly ? `<div class="ae-chart-note">${expected.filter((item) => item?.available).length} of ${expected.length} Actor-months available. Counts sum monthly unique counts across Actors; the same visitor may appear in multiple months and Actors. Source and country shares are estimates weighted by monthly page views.</div>` : ""}
      <div class="ae-quality-summary ae-acquisition-summary ae-stat-ledger ae-stat-ledger-4">
        <article><span>Store page views</span><strong>${integer(totals.webPageViews)}</strong><small>${data.yearly ? "Sum of monthly Actor counts" : "Actor-level unique totals"}</small></article>
        <article><span>Console page views</span><strong>${integer(totals.consolePageViews)}</strong><small>${data.yearly ? "Sum of monthly Actor counts" : "Actor-level unique totals"}</small></article>
        <article><span>Viewing users</span><strong>${integer(totals.viewingUsers)}</strong><small>Across ${available.length} Actors</small></article>
        <article><span>Users with a run</span><strong>${integer(totals.usersWithRun)}</strong><small>${totals.viewingUsers ? `${percent(runViewSignal)} run-to-view ratio` : "No viewing-user baseline"}</small></article>
      </div>
      <div class="ae-acquisition-insights">
        <section><div class="ae-card-heading"><div><span>Traffic sources</span><small>Portfolio mix weighted by Actor page views</small></div></div>${trafficBars(referrers, "referrer")}</section>
        <section><div class="ae-card-heading"><div><span>Audience locations</span><small>Portfolio mix weighted by Actor page views</small></div></div>${trafficBars(countries, "country")}</section>
      </div>
      <section class="ae-acquisition-list-card">
        <div class="ae-card-heading ae-quality-heading">
          <div><span>Acquisition by Actor</span><small>${data.yearly ? "Summed monthly counts · visitors may repeat across months and Actors" : "Actor-level unique counts · the same person may appear under multiple Actors"}</small></div>
          <button type="button" data-ae-marketing-refresh>${status?.status === "loading" ? `Loading ${status.completed}/${status.total}` : tracked.length ? "Refresh acquisition" : "Load acquisition"}</button>
        </div>
        <div class="ae-acquisition-list-head"><span>Actor</span><span>Store</span><span>Console</span><span>Viewing</span><span>Ran</span><span>Signal</span><span></span></div>
        <div class="ae-acquisition-list">${rows}</div>
        ${status?.status === "waiting-request" ? `<div class="ae-quality-notice">${escapeHtml(status.message || "Waiting for authenticated Apify data.")}</div>` : ""}
        ${status?.status === "complete" && status.failed ? `<div class="ae-quality-notice">${integer(status.failed)} ${data.yearly ? "Actor-month" : "Actor"} request${status.failed === 1 ? "" : "s"} could not be loaded. Use refresh to retry.</div>` : ""}
        ${status?.status === "loading" ? `<div class="ae-load-progress"><i style="width:${progress.toFixed(1)}%"></i><span>Processed ${status.completed} of ${status.total} ${data.yearly ? "Actor-months" : "Actors"}</span></div>` : ""}
      </section>
      <p class="ae-acquisition-footnote">Run-to-view ratio compares two separately deduplicated groups and can exceed 100%; use it as a directional indicator, not a conversion rate.</p>
    </div>`;
  }

  function actorBreakdownMarkup(data) {
    const breakdown = data?.actorBreakdown;
    if (!breakdown?.actors?.length) {
      return `<div class="ae-empty ae-empty-actors">
        <div class="ae-empty-icon">▦</div>
        <h2>Waiting for actor data</h2>
        <p>Open the actor breakdown in Apify Monetization for this month, then reload or change the month there.</p>
      </div>`;
    }

    const actors = breakdown.actors.filter((actor) => actorSelected(actor.id));
    if (!actors.length) {
      return `<div class="ae-empty ae-empty-actors"><div class="ae-empty-icon">◌</div><h2>No Actors selected</h2><p>Choose one or more Actors from the filter above to populate this view.</p></div>`;
    }
    const maxProfit = Math.max(...actors.map((actor) => actor.profitUsd), 1);
    const yearly = Boolean(data.yearly);
    const comparisonYear = String(Number(data.month.slice(0, 4)) - 1);
    const comparisonMonth = yearly ? `${comparisonYear}-12` : offsetMonth(data.month, -1);
    const comparisonKeys = yearly ? yearMonthKeys(comparisonYear) : [comparisonMonth];
    const comparisonBreakdown = yearly ? yearlyData(comparisonYear).actorBreakdown : months[comparisonMonth]?.actorBreakdown;
    const comparisonActors = new Map((comparisonBreakdown?.actors || []).map((actor) => [actor.id, actor]));
    const comparisonState = yearly
      ? comparisonKeys.map((key) => monthLoadStatus[key]).find((state) => state?.status === "error")
      : monthLoadStatus[comparisonMonth];
    const comparisonReady = yearly
      ? [...comparisonKeys, ...yearMonthKeys(data.month.slice(0, 4))].every((key) => Array.isArray(months[key]?.actorBreakdown?.actors))
      : Array.isArray(comparisonBreakdown?.actors);
    const comparisonLabel = yearly ? `${comparisonYear} (full year)` : new Date(`${comparisonMonth}-02T12:00:00`).toLocaleDateString("en-US", { month: "short", year: "numeric" });
    const [year, monthNumber] = data.month.split("-").map(Number);
    const daysInMonth = new Date(year, monthNumber, 0).getDate();
    const isCurrentMonth = !yearly && data.month === localDateKey().slice(0, 7);
    const reportedDays = (data.daily || [])
      .filter((day) => dateIsVisibleForMonth(day.date, data.month))
      .map((day) => number(day.date.slice(8)));
    const lastReportedDay = reportedDays.length
      ? Math.max(...reportedDays)
      : isCurrentMonth ? number(localDateKey().slice(8)) : daysInMonth;
    const paceFactor = isCurrentMonth ? daysInMonth / Math.max(1, Math.min(lastReportedDay, daysInMonth)) : 1;
    const totals = actors.reduce((sum, actor) => ({
      revenue: sum.revenue + actor.revenueUsd,
      profit: sum.profit + actor.profitUsd,
      users: sum.users + actor.payingUsers,
      runs: sum.runs + actor.totalRuns,
    }), { revenue: 0, profit: 0, users: 0, runs: 0 });
    const previousSelectedProfit = actors.reduce((sum, actor) => sum + number(comparisonActors.get(actor.id)?.profitUsd), 0);
    const profitChange = comparisonReady ? change(previousSelectedProfit, totals.profit * paceFactor) : null;

    const topRevenueActors = [...actors]
      .filter((actor) => actor.revenueUsd > 0)
      .sort((a, b) => b.revenueUsd - a.revenueUsd)
      .slice(0, 12);
    const maxRevenue = Math.max(...topRevenueActors.map((actor) => actor.revenueUsd), 1);
    const portfolioBars = topRevenueActors.map((actor) => {
      const totalWidth = Math.max(1, (actor.revenueUsd / maxRevenue) * 100);
      const profitWidth = actor.revenueUsd ? Math.max(0, Math.min(100, (actor.profitUsd / actor.revenueUsd) * 100)) : 0;
      const costWidth = Math.max(0, 100 - profitWidth);
      const share = totals.revenue ? actor.revenueUsd / totals.revenue : 0;

      return `<div class="ae-portfolio-row">
        <div class="ae-portfolio-name" title="${escapeHtml(actor.title)}"><strong>${escapeHtml(actor.title)}</strong><span>${percent(share)} of revenue</span></div>
        <div class="ae-portfolio-visual">
          <div class="ae-portfolio-track">
            <div class="ae-portfolio-total" style="width:${totalWidth.toFixed(2)}%">
              <i class="ae-profit-segment" style="width:${profitWidth.toFixed(2)}%"></i>
              <i class="ae-cost-segment" style="width:${costWidth.toFixed(2)}%"></i>
            </div>
          </div>
        </div>
        <div class="ae-portfolio-values"><strong>${money(actor.revenueUsd)}</strong><span>${money(actor.profitUsd)} profit</span></div>
      </div>`;
    }).join("");

    const actorsWithHealth = [...actors]
      .map((actor) => ({
        ...actor,
        problemRuns: actor.failedRuns + actor.abortedRuns + actor.timedOutRuns,
      }));
    const unhealthyActors = actorsWithHealth
      .filter((actor) => actor[healthMetric] > 0)
      .sort((a, b) => b[healthMetric] - a[healthMetric]);
    const healthLabels = {
      problemRuns: "all problems",
      failedRuns: "failed runs",
      abortedRuns: "aborted runs",
      timedOutRuns: "timeouts",
      successfulRuns: "successful runs",
    };
    const reliabilityRows = unhealthyActors.map((actor) => {
      const issueRate = actor.totalRuns ? actor.problemRuns / actor.totalRuns : 0;
      const severity = issueRate >= 0.1 || actor.failedRuns >= 100
        ? "critical"
        : issueRate >= 0.02 || actor.problemRuns >= 20 ? "warning" : "low";
      return `<div class="ae-health-row">
        <div class="ae-health-actor"><span class="ae-health-dot ae-${severity}"></span><div><strong>${escapeHtml(actor.title)}</strong><span>${integer(actor.totalRuns)} total runs</span></div></div>
        <div class="ae-health-metric ae-health-success"><strong>${integer(actor.successfulRuns)}</strong><span>successful</span></div>
        <div class="ae-health-metric ae-health-failed"><strong>${integer(actor.failedRuns)}</strong><span>failed</span></div>
        <div class="ae-health-metric ae-health-aborted"><strong>${integer(actor.abortedRuns)}</strong><span>aborted</span></div>
        <div class="ae-health-metric ae-health-timeout"><strong>${integer(actor.timedOutRuns)}</strong><span>timed out</span></div>
        <div class="ae-health-rate"><strong>${percent(issueRate)}</strong><span>issue rate</span></div>
      </div>`;
    }).join("");

    const rows = actors.map((actor, index) => {
      const initials = actor.title.split(/\s+/).slice(0, 2).map((part) => part[0]).join("").toUpperCase();
      const avatar = actor.pictureUrl
        ? `<img src="${escapeHtml(actor.pictureUrl)}" alt="" loading="lazy" referrerpolicy="no-referrer" />`
        : `<span>${escapeHtml(initials || "A")}</span>`;
      const barWidth = Math.max(0, Math.min(100, (actor.profitUsd / maxProfit) * 100));
      const pricing = actor.pricingModel.replaceAll("_", " ").toLowerCase();
      const comparisonActor = comparisonActors.get(actor.id);
      const firstPublishedMonth = String(actorQuality[actor.id]?.firstPublishedAt || "").slice(0, 7);
      const confirmedNew = Boolean(comparisonReady && !comparisonActor && firstPublishedMonth && firstPublishedMonth > comparisonMonth);
      const trendMetric = (label, currentValue, previousValue) => {
        const movement = change(previousValue, currentValue * paceFactor);
        return `<div><span>${label}</span>${movement === null
          ? `<strong class="ae-muted">—</strong>`
          : `<strong class="${movement >= 0 ? "ae-up" : "ae-down"}">${movement >= 0 ? "↑" : "↓"} ${Math.abs(movement * 100).toFixed(1)}%</strong>`}</div>`;
      };
      let actorTrend;
      if (comparisonReady && comparisonActor) {
        actorTrend = `<div class="ae-actor-trend" title="${escapeHtml(`${isCurrentMonth ? "Projected " : ""}${yearly ? data.month.slice(0, 4) : data.month} performance compared with ${comparisonLabel}`)}">
          ${trendMetric("Revenue", actor.revenueUsd, comparisonActor.revenueUsd)}
          ${trendMetric("Profit", actor.profitUsd, comparisonActor.profitUsd)}
        </div>`;
      } else {
        const trendStatus = !comparisonReady
          ? comparisonState?.status === "error" ? "Unavailable" : "Loading…"
          : confirmedNew ? "New Actor" : "No baseline";
        const trendDetail = !comparisonReady ? comparisonLabel : confirmedNew ? `Published after ${comparisonLabel}` : `Not present in ${comparisonLabel}`;
        actorTrend = `<div class="ae-actor-trend ae-actor-trend-state"><strong class="ae-muted">${escapeHtml(trendStatus)}</strong><span>${escapeHtml(trendDetail)}</span></div>`;
      }

      return `<article class="ae-actor-row">
        <div class="ae-actor-rank">${index + 1}</div>
        <div class="ae-actor-avatar">${avatar}</div>
        <div class="ae-actor-identity">
          <strong title="${escapeHtml(actor.title)}">${escapeHtml(actor.title)}</strong>
          <span>${escapeHtml(actor.username ? `${actor.username}/${actor.name}` : actor.name)}</span>
        </div>
        <div class="ae-actor-profit">
          <strong>${money(actor.profitUsd)}</strong>
          <div><i style="width:${barWidth.toFixed(2)}%"></i></div>
          <span>${money(actor.revenueUsd)} revenue · ${money(actor.costUsd)} cost</span>
        </div>
        ${actorTrend}
        <div class="ae-actor-stat"><strong>${integer(actor.payingUsers)}</strong><span>${yearly ? "monthly paying-user counts" : "paying users"}</span></div>
        <div class="ae-actor-stat"><strong>${percent(actor.successRate)}</strong><span>${integer(actor.totalRuns)} runs</span></div>
        <div class="ae-actor-stat"><strong>${integer(actor.results)}</strong><span>results</span></div>
        <div class="ae-actor-pricing">${escapeHtml(pricing)}</div>
      </article>`;
    }).join("");

    return `<div class="ae-actors-view">
      ${yearly ? `<div class="ae-chart-note">Totals cover loaded months of ${escapeHtml(data.month.slice(0, 4))}. Paying-user counts sum months and Actors; the same person can appear more than once. ${data.month.slice(0, 4) === localDateKey().slice(0, 4) ? "Year-to-date totals include a partial current month; comparisons use the full previous year without projection." : "Comparisons use actual totals for the previous year."}</div>` : ""}
      <div class="ae-actor-summary ae-stat-ledger ae-stat-ledger-4">
        <article><span>Net profit</span><strong>${money(totals.profit)}</strong><small class="${profitChange === null ? "ae-muted" : profitChange >= 0 ? "ae-up" : "ae-down"}">${profitChange === null ? comparisonReady ? "No profit baseline" : comparisonState?.status === "error" ? "Comparison unavailable" : "Loading comparison…" : `${profitChange >= 0 ? "↑" : "↓"} ${Math.abs(profitChange * 100).toFixed(1)}% ${isCurrentMonth ? "projected " : ""}vs ${yearly ? comparisonYear : "previous"}`}</small></article>
        <article><span>Revenue</span><strong>${money(totals.revenue)}</strong><small>${actors.length} Actors</small></article>
        <article><span>Paying users</span><strong>${integer(totals.users)}</strong><small>${yearly ? "Sum across months and Actors" : "Sum across actors"}</small></article>
        <article><span>Total runs</span><strong>${integer(totals.runs)}</strong><small>For captured ${yearly ? "year" : "month"}</small></article>
      </div>
      <section class="ae-portfolio-card">
        <div class="ae-card-heading ae-section-heading">
          <div><span>Revenue, profit, and cost by Actor</span><small>Top Actors for the selected ${yearly ? "year" : "month"}</small></div>
          <div class="ae-legend"><i class="ae-green"></i>Net profit <i class="ae-orange"></i>Cost</div>
        </div>
        <div class="ae-portfolio-list">${portfolioBars || `<div class="ae-inline-empty">No revenue reported for this ${yearly ? "year" : "month"}.</div>`}</div>
        <div class="ae-chart-note">Each full bar is an Actor’s revenue. Profit and cost are stacked inside it, so profit + cost = revenue.</div>
      </section>
      <section class="ae-health-card">
        <div class="ae-card-heading ae-section-heading">
          <div><span>Run reliability by Actor</span><small>${yearly ? "Yearly" : "Monthly"} totals · ranked by ${healthLabels[healthMetric]}</small></div>
          <span class="ae-problem-count">${integer(unhealthyActors.reduce((sum, actor) => sum + actor[healthMetric], 0))} ${healthLabels[healthMetric]}</span>
        </div>
        <div class="ae-health-filters">
          <button type="button" data-ae-health="problemRuns" class="${healthMetric === "problemRuns" ? "ae-active" : ""}">All issues</button>
          <button type="button" data-ae-health="failedRuns" class="${healthMetric === "failedRuns" ? "ae-active" : ""}">Failed</button>
          <button type="button" data-ae-health="abortedRuns" class="${healthMetric === "abortedRuns" ? "ae-active" : ""}">Aborted</button>
          <button type="button" data-ae-health="timedOutRuns" class="${healthMetric === "timedOutRuns" ? "ae-active" : ""}">Timed out</button>
          <button type="button" data-ae-health="successfulRuns" class="${healthMetric === "successfulRuns" ? "ae-active" : ""}">Successful</button>
        </div>
        <div class="ae-health-head"><span>Actor</span><span>Success</span><span>Failed</span><span>Aborted</span><span>Timeout</span><span>Rate</span></div>
        <div class="ae-health-list">${reliabilityRows || '<div class="ae-inline-empty">No failed, aborted, or timed-out runs 🎉</div>'}</div>
      </section>
      <section class="ae-actor-list-card">
        <div class="ae-card-heading ae-actor-heading">
          <div><span>Actor performance table</span><small>Ranked by net profit</small></div>
          <div class="ae-actor-heading-meta">
            <small>${comparisonReady ? `${isCurrentMonth ? "Projected trends" : "Trends"} vs ${escapeHtml(comparisonLabel)}` : comparisonState?.status === "error" ? `Previous-${yearly ? "year" : "month"} trends unavailable` : `Loading ${escapeHtml(comparisonLabel)} trends…`}</small>
            ${!comparisonReady && comparisonState?.status === "error" ? `<button type="button" ${yearly ? `data-ae-load-year-comparison="${comparisonYear}"` : `data-ae-load-comparison="${escapeHtml(comparisonMonth)}"`}>Retry</button>` : ""}
          </div>
        </div>
        <div class="ae-actor-list">${rows}</div>
      </section>
      <footer>${breakdown.capturedAt ? `Actor breakdown captured locally ${new Date(breakdown.capturedAt).toLocaleString()}` : "Capture time unavailable"}</footer>
    </div>`;
  }

  function overviewSparkline(daily) {
    const width = 520;
    const height = 112;
    const revenue = daily.map((day) => day.revenueUsd);
    const profit = daily.map((day) => day.profitUsd);
    const maxValue = Math.max(...revenue, ...profit, 1);
    const minValue = Math.min(...revenue, ...profit, 0);
    const revenuePath = linePath(revenue, width, height, minValue, maxValue);
    const profitPath = linePath(profit, width, height, minValue, maxValue);
    const span = maxValue - minValue || 1;
    const xFor = (index) => daily.length > 1 ? index * width / (daily.length - 1) : width / 2;
    const yFor = (value) => height - ((value - minValue) / span) * height;
    const step = daily.length > 1 ? width / (daily.length - 1) : width;
    const hoverTargets = daily.map((day, index) => {
      const previousDay = daily[index - 1];
      const x = xFor(index);
      const zoneLeft = daily.length === 1 ? 0 : Math.max(0, x - step / 2);
      const zoneRight = daily.length === 1 ? width : Math.min(width, x + step / 2);
      const revenueChange = previousDay?.revenueUsd
        ? (day.revenueUsd - previousDay.revenueUsd) / Math.abs(previousDay.revenueUsd)
        : null;
      const profitChange = previousDay?.profitUsd
        ? (day.profitUsd - previousDay.profitUsd) / Math.abs(previousDay.profitUsd)
        : null;
      const payload = escapeHtml(JSON.stringify({
        date: day.date,
        revenueUsd: day.revenueUsd,
        profitUsd: day.profitUsd,
        costUsd: day.costUsd,
        margin: day.revenueUsd ? day.profitUsd / day.revenueUsd : 0,
        revenueChange,
        profitChange,
        previousRevenueUsd: previousDay ? previousDay.revenueUsd : null,
        previousProfitUsd: previousDay ? previousDay.profitUsd : null,
      }));
      return `<g class="ae-overview-pulse-hit" data-ae-pulse-tooltip="${payload}">
        <line x1="${x.toFixed(2)}" y1="0" x2="${x.toFixed(2)}" y2="${height}" class="ae-overview-pulse-guide" />
        <circle cx="${x.toFixed(2)}" cy="${yFor(day.revenueUsd).toFixed(2)}" r="3.5" class="ae-overview-pulse-point ae-revenue-point" />
        <circle cx="${x.toFixed(2)}" cy="${yFor(day.profitUsd).toFixed(2)}" r="3.5" class="ae-overview-pulse-point ae-profit-point" />
        <rect x="${zoneLeft.toFixed(2)}" y="0" width="${Math.max(1, zoneRight - zoneLeft).toFixed(2)}" height="${height}" class="ae-overview-pulse-zone" />
      </g>`;
    }).join("");
    const shortDate = (date) => new Date(`${date}T12:00:00`).toLocaleDateString("en-US", { month: "short", day: "numeric" });
    return `<div class="ae-overview-pulse-wrap">
      <svg class="ae-overview-sparkline" viewBox="-57 -8 ${width + 61} ${height + 16}" role="img" aria-label="Interactive daily revenue and profit trend">
        ${[maxValue, (minValue + maxValue) / 2, minValue].map(value => `<g transform="translate(0 ${yFor(value)})"><line x2="${width}" class="ae-overview-spark-base"/><text x="-6" dy=".32em" text-anchor="end" class="ae-stack-tick">${compactMoney(value)}</text></g>`).join("")}
        <path d="${revenuePath}" class="ae-overview-spark-revenue"></path>
        <path d="${profitPath}" class="ae-overview-spark-profit"></path>
        ${hoverTargets}
      </svg>
      <div class="ae-overview-pulse-range"><span>${escapeHtml(shortDate(daily[0].date))}</span><span>Hover any day for details</span><span>${escapeHtml(shortDate(daily.at(-1).date))}</span></div>
    </div>`;
  }

  function commandOverviewMarkup(data, overviewData, previous) {
    const actors = selectedActors(data);
    const comparisonMonth = offsetMonth(data.month, -1);
    const comparisonState = monthLoadStatus[comparisonMonth];
    const comparisonLabel = new Date(`${comparisonMonth}-02T12:00:00`).toLocaleDateString("en-US", { month: "long", year: "numeric" });
    const previousActors = new Map((previous?.actorBreakdown?.actors || []).map((actor) => [actor.id, actor]));
    const [year, monthNumber] = data.month.split("-").map(Number);
    const daysInMonth = new Date(year, monthNumber, 0).getDate();
    const currentMonth = localDateKey().slice(0, 7);
    const isCurrentMonth = data.month === currentMonth;
    const lastDataDay = Math.max(...overviewData.daily.map((day) => number(day.date.slice(8))), 1);
    const reportedDay = isCurrentMonth ? Math.min(lastDataDay, number(localDateKey().slice(8))) : lastDataDay;
    const paceFactor = isCurrentMonth ? daysInMonth / Math.min(reportedDay, daysInMonth) : 1;
    const pacedRevenue = overviewData.total.revenueUsd * paceFactor;
    const pacedProfit = overviewData.total.profitUsd * paceFactor;
    const revenueChange = previous?.total ? change(previous.total.revenueUsd, pacedRevenue) : null;
    const profitChange = previous?.total ? change(previous.total.profitUsd, pacedProfit) : null;
    const trend = (value, fallback = "No previous period") => value === null
      ? `<span class="ae-muted">${fallback}</span>`
      : `<span class="${value >= 0 ? "ae-up" : "ae-down"}">${value >= 0 ? "↑" : "↓"} ${Math.abs(value * 100).toFixed(1)}% ${isCurrentMonth ? "projected vs previous" : "vs previous"}</span>`;
    const bestDay = overviewData.daily.reduce((best, day) => day.profitUsd > best.profitUsd ? day : best, overviewData.daily[0]);
    const latestDay = overviewData.daily.at(-1);
    const avgRevenue = overviewData.total.revenueUsd / Math.max(overviewData.daily.length, 1);

    const actorRevenueTotal = actors.reduce((sum, actor) => sum + actor.revenueUsd, 0);
    const contributors = [...actors].sort((a, b) => b.revenueUsd - a.revenueUsd);
    const concentration = (count) => actorRevenueTotal
      ? contributors.slice(0, count).reduce((sum, actor) => sum + actor.revenueUsd, 0) / actorRevenueTotal
      : 0;
    const contributorRows = contributors.slice(0, 5).map((actor, index) => {
      const share = actorRevenueTotal ? actor.revenueUsd / actorRevenueTotal : 0;
      return `<div class="ae-overview-contributor">
        <span class="ae-overview-rank">${index + 1}</span>
        <div class="ae-overview-actor"><strong>${escapeHtml(actor.title)}</strong><span>${percent(share)} of revenue</span></div>
        <div class="ae-overview-share"><i style="width:${Math.max(1, share * 100).toFixed(1)}%"></i></div>
        <div class="ae-overview-money"><strong>${compactMoney(actor.revenueUsd)}</strong><span>${compactMoney(actor.profitUsd)} profit</span></div>
      </div>`;
    }).join("") || '<div class="ae-overview-empty">No Actor revenue data.</div>';

    const movers = previous ? actors.map((actor) => {
      const previousActor = previousActors.get(actor.id);
      const comparableRevenue = actor.revenueUsd * paceFactor;
      const deltaUsd = comparableRevenue - number(previousActor?.revenueUsd);
      const delta = previousActor?.revenueUsd ? deltaUsd / Math.abs(previousActor.revenueUsd) : null;
      const firstPublishedMonth = String(actorQuality[actor.id]?.firstPublishedAt || "").slice(0, 7);
      const confirmedNew = Boolean(!previousActor && previous?.month && firstPublishedMonth && firstPublishedMonth > previous.month);
      return { actor, comparableRevenue, deltaUsd, delta, hasBaseline: Boolean(previousActor), confirmedNew };
    }).filter((item) => item.actor.revenueUsd > 0 || item.deltaUsd !== 0)
      .sort((a, b) => Math.abs(b.deltaUsd) - Math.abs(a.deltaUsd)).slice(0, 5) : [];
    const moverRows = movers.map((item) => {
      const tone = item.hasBaseline ? (item.deltaUsd >= 0 ? "ae-up" : "ae-down") : "ae-muted";
      const status = item.hasBaseline
        ? `${item.delta >= 0 ? "+" : ""}${(item.delta * 100).toFixed(1)}%`
        : item.confirmedNew ? "New Actor" : "No baseline";
      const statusTitle = item.hasBaseline
        ? "Revenue change against the matching Actor in the previous loaded month"
        : item.confirmedNew
          ? "The Actor was first published after the comparison month"
          : "No matching Actor revenue record exists in the previous loaded month";
      const amount = item.hasBaseline
        ? `${item.deltaUsd >= 0 ? "+" : "−"}${compactMoney(Math.abs(item.deltaUsd))}`
        : `${compactMoney(item.comparableRevenue)} ${isCurrentMonth ? "pace" : "revenue"}`;
      return `<div class="ae-overview-mover">
        <div class="ae-overview-actor"><strong>${escapeHtml(item.actor.title)}</strong><span>${isCurrentMonth ? "Projected month" : "Selected month"}</span></div>
        <strong class="${tone}" title="${escapeHtml(statusTitle)}">${escapeHtml(status)}</strong>
        <span class="${tone}">${escapeHtml(amount)}</span>
      </div>`;
    }).join("") || `<div class="ae-overview-empty">${comparisonState?.status === "loading"
        ? `Loading ${escapeHtml(comparisonLabel)} revenue and Actor data…`
      : comparisonState?.status === "error"
        ? `Could not load ${escapeHtml(comparisonLabel)}. ${escapeHtml(comparisonState.message || "Try again.")}`
        : `Preparing the ${escapeHtml(comparisonLabel)} revenue comparison…`}</div>`;

    const alertsByActor = new Map();
    const addAlert = (actor, priority, type, message, tone) => {
      if (!actor || priority <= number(alertsByActor.get(actor.id)?.priority)) return;
      alertsByActor.set(actor.id, { actor, priority, type, message, tone });
    };
    for (const actor of actors) {
      const failed = actor.failedRuns + actor.timedOutRuns;
      const failureRate = actor.totalRuns ? failed / actor.totalRuns : 0;
      if (failed > 0) addAlert(actor, 80 + failureRate * 100, "Reliability", `${integer(failed)} failed or timed-out runs · ${percent(failureRate)}`, "critical");
      if (actor.profitUsd < 0) addAlert(actor, 95, "Economics", `${money(actor.profitUsd)} net loss this month`, "critical");
      else if (actor.revenueUsd > 0 && actor.margin < .5) addAlert(actor, 70, "Economics", `${percent(actor.margin)} profit margin`, "warning");
      const quality = actorQuality[actor.id];
      if (quality?.hasQualityScore && quality.quality < .7) addAlert(actor, 75, "Quality", `${(quality.quality * 100).toFixed(1)} quality score`, "warning");
      const missingChecks = quality ? [quality.hasInputSchema, quality.hasOutputSchema, quality.hasReadme].filter((value) => !value).length : 0;
      if (missingChecks) addAlert(actor, 55 + missingChecks, "Store readiness", `${missingChecks} quality requirement${missingChecks === 1 ? "" : "s"} missing`, "warning");
      if (quality?.improvements?.length) addAlert(actor, 45 + quality.improvements.length, "Quality", `${quality.improvements.length} recommended improvement${quality.improvements.length === 1 ? "" : "s"}`, "neutral");
      const marketing = data.actorMarketing?.[actor.id];
      const pageViews = number(marketing?.webPageViews) + number(marketing?.consolePageViews);
      if (marketing?.available && pageViews >= 10 && marketing.usersWithRun === 0) addAlert(actor, 72, "Acquisition", `${integer(pageViews)} page views but no users with a run`, "warning");
    }
    const alerts = [...alertsByActor.values()].sort((a, b) => b.priority - a.priority).slice(0, 6);
    const alertRows = alerts.map((alert) => `<div class="ae-overview-alert">
      <span class="ae-overview-alert-dot ae-${alert.tone}"></span>
      <div><strong>${escapeHtml(alert.actor.title)}</strong><span>${escapeHtml(alert.message)}</span></div>
      <small>${escapeHtml(alert.type)}</small>
    </div>`).join("") || '<div class="ae-overview-clear"><span>✓</span><div><strong>No significant issues detected</strong><p>Loaded portfolio signals look healthy.</p></div></div>';

    const totalRuns = actors.reduce((sum, actor) => sum + actor.totalRuns, 0);
    const successfulRuns = actors.reduce((sum, actor) => sum + actor.successfulRuns, 0);
    const portfolioSuccess = totalRuns ? successfulRuns / totalRuns : 0;
    const problemActors = actors.filter((actor) => actor.failedRuns + actor.abortedRuns + actor.timedOutRuns > 0).length;
    const marketing = actors.map((actor) => data.actorMarketing?.[actor.id]).filter((item) => item?.available);
    const marketingTotals = marketing.reduce((sum, item) => ({
      views: sum.views + item.webPageViews + item.consolePageViews,
      runners: sum.runners + item.usersWithRun,
    }), { views: 0, runners: 0 });
    const sources = new Map();
    for (const item of marketing) {
      const weight = Math.max(1, item.webPageViews + item.consolePageViews);
      for (const source of item.topReferrers) sources.set(source.origin, number(sources.get(source.origin)) + weight * source.trafficPercent);
    }
    const topSource = [...sources.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] || "Not loaded";
    const qualities = actors.map((actor) => actorQuality[actor.id]).filter((item) => item?.hasQualityScore);
    const averageQuality = qualities.length ? qualities.reduce((sum, item) => sum + item.quality, 0) / qualities.length : 0;
    const qualityActions = qualities.reduce((sum, item) => sum + (item.improvements?.length || 0), 0);
    const readinessGaps = qualities.reduce((sum, item) => sum + [item.hasInputSchema, item.hasOutputSchema, item.hasReadme].filter((value) => !value).length, 0);

    return `<div class="ae-command-overview">
      <section class="ae-overview-summary">
        <div class="ae-overview-summary-primary">
          <span>Portfolio revenue</span>
          <strong>${money(overviewData.total.revenueUsd)}</strong>
          ${trend(revenueChange)}
        </div>
        <div class="ae-overview-summary-metrics">
          <article><span>Net profit</span><strong>${money(overviewData.total.profitUsd)}</strong>${trend(profitChange)}</article>
          <article><span>Profit margin</span><strong>${percent(overviewData.total.margin)}</strong><small>After platform and run costs</small></article>
          <article><span>Operating cost</span><strong>${money(overviewData.total.costUsd)}</strong><small>${percent(overviewData.total.revenueUsd ? overviewData.total.costUsd / overviewData.total.revenueUsd : 0)} of revenue</small></article>
          <article><span>${isCurrentMonth ? "Revenue forecast" : "Final revenue"}</span><strong>${money(pacedRevenue)}</strong><small>${isCurrentMonth ? `${reportedDay} of ${daysInMonth} days reported` : `${overviewData.daily.length} reported days`}</small></article>
        </div>
      </section>

      <div class="ae-overview-primary-grid">
        <section class="ae-overview-card ae-overview-trend-card">
          <div class="ae-card-heading"><div><span>Daily financial trend</span><small>Portfolio revenue and profit by day · hover for details</small></div><div class="ae-legend"><i class="ae-purple"></i>Revenue <i class="ae-green"></i>Profit</div></div>
          ${overviewSparkline(overviewData.daily)}
          <div class="ae-overview-trend-stats">
            <div><span>Latest revenue</span><strong>${money(latestDay.revenueUsd)}</strong><small>${escapeHtml(latestDay.date)}</small></div>
            <div><span>Latest profit</span><strong>${money(latestDay.profitUsd)}</strong><small>${percent(latestDay.revenueUsd ? latestDay.profitUsd / latestDay.revenueUsd : 0)} margin</small></div>
            <div><span>Best profit day</span><strong>${money(bestDay.profitUsd)}</strong><small>${escapeHtml(bestDay.date)}</small></div>
            <div><span>Average revenue</span><strong>${money(avgRevenue)}</strong><small>${money(pacedProfit)} projected profit</small></div>
          </div>
        </section>
        <section class="ae-overview-card ae-overview-attention-card">
          <div class="ae-card-heading"><div><span>Priority alerts</span><small>${alerts.length ? `${alerts.length} portfolio signals to review` : "No urgent portfolio signals"}</small></div><button type="button" data-ae-go-to="runs">Run activity →</button></div>
          <div class="ae-overview-alerts">${alertRows}</div>
        </section>
      </div>

      <div class="ae-overview-secondary-grid">
        <section class="ae-overview-card">
          <div class="ae-card-heading"><div><span>Top revenue Actors</span><small>Top 1: ${percent(concentration(1))} · Top 3: ${percent(concentration(3))}</small></div><button type="button" data-ae-go-to="actors">Actor performance →</button></div>
          <div class="ae-overview-contributors">${contributorRows}</div>
        </section>
        <section class="ae-overview-card">
          <div class="ae-card-heading"><div><span>Revenue change by Actor</span><small>${previous ? `${isCurrentMonth ? "Projected" : "Actual"} revenue vs ${escapeHtml(previous.month || "previous period")}` : `Compare with ${escapeHtml(comparisonLabel)}`}</small></div>${!previous && comparisonState?.status === "error" ? `<button type="button" class="ae-comparison-load" data-ae-load-comparison="${escapeHtml(comparisonMonth)}">Retry</button>` : ""}</div>
          <div class="ae-overview-movers">${moverRows}</div>
        </section>
      </div>

      <div class="ae-overview-snapshot-grid">
        <section class="ae-overview-snapshot"><div class="ae-overview-snapshot-head"><span class="ae-overview-snapshot-icon ae-health-icon">✓</span><button type="button" data-ae-go-to="runs">Run reliability →</button></div><strong>${percent(portfolioSuccess)}</strong><span>run success rate</span><div><b>${integer(problemActors)}</b> Actors with run issues · <b>${integer(totalRuns)}</b> total runs</div></section>
        <section class="ae-overview-snapshot"><div class="ae-overview-snapshot-head"><span class="ae-overview-snapshot-icon ae-acquisition-icon">◎</span><button type="button" data-ae-go-to="acquisition">Acquisition →</button></div><strong>${integer(marketingTotals.runners)}</strong><span>users who ran an Actor</span><div><b>${integer(marketingTotals.views)}</b> page views · Top source: <b>${escapeHtml(topSource)}</b></div></section>
        <section class="ae-overview-snapshot"><div class="ae-overview-snapshot-head"><span class="ae-overview-snapshot-icon ae-quality-icon">◇</span><button type="button" data-ae-go-to="quality">Actor quality →</button></div><strong>${qualities.length ? (averageQuality * 100).toFixed(1) : "—"}</strong><span>average quality score</span><div><b>${integer(readinessGaps)}</b> readiness gaps · <b>${integer(qualityActions)}</b> actions</div></section>
      </div>
      <footer>Captured locally ${new Date(overviewData.capturedAt).toLocaleString()}</footer>
    </div>`;
  }

  function dashboardMarkup(data) {
    if (!data) {
      return `<div class="ae-empty">
        <div class="ae-empty-icon">↗</div>
        <h2>Waiting for earnings data</h2>
        <p>Open the Apify Monetization dashboard, then reload the page. This extension will visualize the response locally.</p>
      </div>`;
    }

    if (activeView === "quality") data = qualityData();
    else if (timeframe === "year") data = yearlyData(yearlySelection || data.month.slice(0, 4));
    const overviewData = overviewForSelection(data);
    const hasOverview = Array.isArray(overviewData.daily) && overviewData.daily.length > 0 && overviewData.total;
    const periodMonth = activeView === "quality"
      ? timeframe === "year" ? `${yearlySelection || selectedMonth?.slice(0, 4) || localDateKey().slice(0, 4)}-01` : selectedMonth || localDateKey().slice(0, 7)
      : data.month;
    const monthLabel = data.custom ? `${dateRange.start} – ${dateRange.end}` : timeframe === "year" ? periodMonth.slice(0, 4) : new Date(`${periodMonth}-02T00:00:00`).toLocaleDateString("en-US", { month: "long", year: "numeric" });
    const controlMonth = timeframe === "year" ? periodMonth : pendingMonth || periodMonth;
    const [selectedYear, selectedMonthNumber] = controlMonth.split("-");
    const currentYear = new Date().getFullYear();
    const years = [...new Set([
      ...Object.keys(months).map((key) => Number(key.slice(0, 4))),
      ...Array.from({ length: 7 }, (_, index) => currentYear - index),
    ])].filter(Number.isFinite).sort((a, b) => b - a);
    const monthNames = Array.from({ length: 12 }, (_, index) => new Date(2020, index, 1).toLocaleDateString("en-US", { month: "short" }));
    const actorsForPicker = data.actorBreakdown?.actors || [];
    const pickedCount = selectedActorIds === null ? actorsForPicker.length : actorsForPicker.filter((actor) => selectedActorIds.has(actor.id)).length;
    const actorFilterLabel = selectedActorIds === null ? "All Actors" : `${pickedCount} selected`;
    const loadState = monthLoadStatus[controlMonth];
    const shellStart = `<div class="ae-dashboard">
      <div class="ae-period-row">
        <div>
          <div class="ae-eyebrow">Actor portfolio</div>
          <h2>${escapeHtml(monthLabel)}</h2>
        </div>
        <div class="ae-dashboard-controls">
          <div class="ae-period-picker">
            <select id="ae-timeframe" aria-label="Timeframe"><option value="month" ${timeframe === "month" ? "selected" : ""}>Month</option><option value="year" ${timeframe === "year" ? "selected" : ""}>Year</option><option value="range" ${data.custom ? "selected" : ""}>Custom range</option></select>
            ${data.custom ? `<form id="ae-range-form"><label>From <input type="date" required id="ae-range-start" value="${rangeDraft.start}" max="${localDateKey()}"></label><label>To <input type="date" required id="ae-range-end" value="${rangeDraft.end}" max="${localDateKey()}" min="${rangeDraft.start}"></label><button>Apply</button></form>` : `
            <select id="ae-month-number" aria-label="Month" ${data.yearly ? "hidden" : ""}>${monthNames.map((name, index) => { const value = String(index + 1).padStart(2, "0"); return `<option value="${value}" ${value === selectedMonthNumber ? "selected" : ""}>${escapeHtml(name)}</option>`; }).join("")}</select>
            <select id="ae-year-number" aria-label="Year">${years.map((year) => `<option value="${year}" ${String(year) === selectedYear ? "selected" : ""}>${year}</option>`).join("")}</select>
            <button id="ae-load-month" type="button">${loadState?.status === "loading" ? "Loading…" : "Load"}</button>`}
          </div>
          <div class="ae-actor-picker ${actorPickerOpen ? "ae-picker-open" : ""}">
            <button id="ae-actor-picker-button" type="button" aria-haspopup="true" aria-expanded="${actorPickerOpen}"><span>${escapeHtml(actorFilterLabel)}</span><i>⌄</i></button>
            <div class="ae-actor-picker-menu">
              <div class="ae-picker-actions"><button type="button" data-ae-actors-action="all">Select all</button><button type="button" data-ae-actors-action="none">Clear</button></div>
              <input id="ae-actor-search" type="search" placeholder="Search Actors…" autocomplete="off" />
              <div class="ae-picker-list">
                ${actorsForPicker.map((actor) => `<label data-ae-actor-label="${escapeHtml(`${actor.title} ${actor.name}`.toLowerCase())}"><input type="checkbox" data-ae-actor-id="${escapeHtml(actor.id)}" ${actorSelected(actor.id) ? "checked" : ""}/><span>${escapeHtml(actor.title)}</span><small>${escapeHtml(actor.name)}</small></label>`).join("") || '<div class="ae-picker-empty">Actor data has not loaded yet.</div>'}
              </div>
            </div>
          </div>
        </div>
      </div>
      ${activeView !== "quality" && loadState?.status === "error" ? `<div class="ae-month-error">${escapeHtml(loadState.message)}</div>` : ""}
      <nav class="ae-tabs" aria-label="Dashboard sections">
        ${data.yearly ? "" : `
        <button type="button" data-ae-view="overview" class="${activeView === "overview" ? "ae-active" : ""}">Overview</button>`}
        <button type="button" data-ae-view="daily" class="${activeView === "daily" ? "ae-active" : ""}">${data.yearly ? "Monthly" : "Daily"} earnings <span>${Object.keys(data.actorDaily || {}).length || ""}</span></button>
        ${data.custom ? "" : `<button type="button" data-ae-view="runs" class="${activeView === "runs" ? "ae-active" : ""}">Run activity <span>${Object.keys(data.actorRunDaily || {}).length || ""}</span></button>
        <button type="button" data-ae-view="users" class="${activeView === "users" ? "ae-active" : ""}">User activity <span>${Object.keys(data.actorUserDaily || {}).length || ""}</span></button>
        <button type="button" data-ae-view="actors" class="${activeView === "actors" ? "ae-active" : ""}">Actor performance <span>${pickedCount || ""}</span></button>
        <button type="button" data-ae-view="quality" class="${activeView === "quality" ? "ae-active" : ""}">Actor quality <span>${actorsForPicker.filter((actor) => actorQuality[actor.id]).length || ""}</span></button>
        <button type="button" data-ae-view="acquisition" class="${activeView === "acquisition" ? "ae-active" : ""}">Traffic &amp; acquisition <span>${Object.keys(data.actorMarketing || {}).length || ""}</span></button>`}
      </nav>`;

    if (data.custom) {
      const gaps = [...new Set([...data.missing, ...(activeView === "daily" || selectedActorIds !== null ? data.missingActors : [])])];
      const coverage = gaps.length ? `<div class="ae-chart-note">Partial totals · missing data for ${gaps.map(key => {
        const reason = monthLoadStatus[key]?.message || dailyLoadStatus[key]?.message;
        return reason ? `${key} (${escapeHtml(reason)})` : key;
      }).join(", ")}. ${rangeRequest ? "Loading daily records…" : "Apply the range again to retry."}</div>` : "";
      let body;
      if (activeView === "daily") {
        if (Object.entries(data.actorDaily).some(([id, days]) => actorSelected(id) && days.length)) body = dailyMixMarkup(data);
      } else if (overviewData.daily.length) {
        body = `${financialLedger(overviewData.total)}<section class="ae-overview-card"><div class="ae-card-heading"><span>Daily financial trend</span><div class="ae-legend"><i class="ae-purple"></i>Revenue <i class="ae-green"></i>Profit</div></div>${overviewSparkline(overviewData.daily)}</section>`;
      }
      return `${shellStart}${coverage}${body || '<div class="ae-chart-note">No daily records for this selection.</div>'}</div>`;
    }

    if (activeView === "quality") return `${shellStart}<div class="ae-chart-note">Current quality signals across known Actors. Quality is independent of the selected month or year.</div>${actorQualityMarkup(data)}</div>`;

    if (data.yearly) {
      const keys = yearMonthKeys(data.month.slice(0, 4));
      const loaded = keys.filter((key) => months[key]?.actorBreakdown).length;
      const loading = keys.filter((key) => monthLoadStatus[key]?.status === "loading").length;
      const failed = keys.filter((key) => monthLoadStatus[key]?.status === "error");
      return `${shellStart}<div class="ae-chart-note">${loaded} of ${keys.length} elapsed months available${loading ? ` · Loading ${loading} months…` : ""}. ${data.month.slice(0, 4) === String(currentYear) ? "Current month is partial. Future months have no data." : ""} ${failed.length ? `Unavailable: ${failed.map((key) => `${escapeHtml(key)} (${escapeHtml(monthLoadStatus[key].message)})`).join(", ")}. Click Load to retry.` : ""}</div>${activeView === "runs" ? dailyRunsMarkup(data) : activeView === "users" ? dailyUsersMarkup(data) : activeView === "actors" ? actorBreakdownMarkup(data) : activeView === "acquisition" ? actorMarketingMarkup(data) : dailyMixMarkup(data)}</div>`;
    }

    if (!hasOverview) {
      const overviewEmpty = selectedActorIds?.size === 0
        ? '<div class="ae-empty ae-empty-actors"><div class="ae-empty-icon">◌</div><h2>No Actors selected</h2><p>Choose one or more Actors from the filter above to populate this view.</p></div>'
        : '<div class="ae-empty ae-empty-actors"><div class="ae-empty-icon">↗</div><h2>Waiting for daily totals</h2><p>Apify has loaded the Actor breakdown, but not the daily profit-margin series for this selection yet.</p></div>';
      return `${shellStart}
        <div class="ae-view ${activeView === "overview" ? "ae-visible" : ""}" data-ae-section="overview">
          ${overviewEmpty}
        </div>
        <div class="ae-view ${activeView === "daily" ? "ae-visible" : ""}" data-ae-section="daily">${dailyMixMarkup(data)}</div>
        <div class="ae-view ${activeView === "runs" ? "ae-visible" : ""}" data-ae-section="runs">${dailyRunsMarkup(data)}</div>
        <div class="ae-view ${activeView === "users" ? "ae-visible" : ""}" data-ae-section="users">${dailyUsersMarkup(data)}</div>
        <div class="ae-view ${activeView === "actors" ? "ae-visible" : ""}" data-ae-section="actors">${actorBreakdownMarkup(data)}</div>
        <div class="ae-view ${activeView === "quality" ? "ae-visible" : ""}" data-ae-section="quality">${actorQualityMarkup(data)}</div>
        <div class="ae-view ${activeView === "acquisition" ? "ae-visible" : ""}" data-ae-section="acquisition">${actorMarketingMarkup(data)}</div>
      </div>`;
    }

    const previousKey = offsetMonth(data.month, -1);
    const previousData = months[previousKey];
    const previousReady = Array.isArray(previousData?.daily)
      && Array.isArray(previousData?.actorBreakdown?.actors);
    const previous = previousReady ? overviewForSelection(previousData) : null;

    return `${shellStart}
      <div class="ae-view ${activeView === "overview" ? "ae-visible" : ""}" data-ae-section="overview">
        ${commandOverviewMarkup(data, overviewData, previous)}
      </div>
      <div class="ae-view ${activeView === "daily" ? "ae-visible" : ""}" data-ae-section="daily">
        ${dailyMixMarkup(data)}
      </div>
      <div class="ae-view ${activeView === "runs" ? "ae-visible" : ""}" data-ae-section="runs">
        ${dailyRunsMarkup(data)}
      </div>
      <div class="ae-view ${activeView === "users" ? "ae-visible" : ""}" data-ae-section="users">
        ${dailyUsersMarkup(data)}
      </div>
      <div class="ae-view ${activeView === "actors" ? "ae-visible" : ""}" data-ae-section="actors">
        ${actorBreakdownMarkup(data)}
      </div>
      <div class="ae-view ${activeView === "quality" ? "ae-visible" : ""}" data-ae-section="quality">
        ${actorQualityMarkup(data)}
      </div>
      <div class="ae-view ${activeView === "acquisition" ? "ae-visible" : ""}" data-ae-section="acquisition">
        ${actorMarketingMarkup(data)}
      </div>
    </div>`;
  }

  function apifyTheme() {
    const explicitValues = [
      document.documentElement?.getAttribute("data-theme"),
      document.documentElement?.getAttribute("data-color-scheme"),
      document.body?.getAttribute("data-theme"),
      document.body?.getAttribute("data-color-scheme"),
      document.documentElement?.className,
      document.body?.className,
    ].filter((value) => typeof value === "string").join(" ").toLowerCase();
    if (/(^|[\s_-])dark([\s_-]|$)/.test(explicitValues)) return "dark";
    if (/(^|[\s_-])light([\s_-]|$)/.test(explicitValues)) return "light";

    const themedElement = document.querySelector([
      'body > [data-theme="dark"]', 'body > [data-color-scheme="dark"]',
      'body > [data-theme="light"]', 'body > [data-color-scheme="light"]',
      '#root[data-theme]', '#root[data-color-scheme]',
      '#app[data-theme]', '#app[data-color-scheme]',
    ].join(", "));
    const declaredTheme = themedElement?.getAttribute("data-theme") || themedElement?.getAttribute("data-color-scheme");
    if (declaredTheme === "dark" || declaredTheme === "light") return declaredTheme;

    const backgroundElements = [document.querySelector("main"), document.body, document.documentElement].filter(Boolean);
    for (const element of backgroundElements) {
      const match = getComputedStyle(element).backgroundColor.match(/[\d.]+/g)?.map(Number);
      if (!match || match.length < 3 || (match.length > 3 && match[3] < .15)) continue;
      const [red, green, blue] = match;
      const luminance = (.2126 * red + .7152 * green + .0722 * blue) / 255;
      return luminance < .5 ? "dark" : "light";
    }
    return window.matchMedia?.("(prefers-color-scheme: dark)").matches ? "dark" : "light";
  }

  function syncApifyTheme(root = document.getElementById(UI_ID)) {
    if (!root) return;
    const theme = apifyTheme();
    if (root.dataset.aeTheme !== theme) root.dataset.aeTheme = theme;
  }

  function ensureUi() {
    let root = document.getElementById(UI_ID);
    if (root) return root;
    if (!document.documentElement) return null;

    root = document.createElement("div");
    root.id = UI_ID;
    root.innerHTML = `<button id="ae-launcher" type="button" aria-label="Open Apify earnings dashboard">
        <span class="ae-launcher-icon" aria-hidden="true">${LOGO_MARK}</span><span id="ae-launcher-label">Analytics</span>
      </button>
      <div id="ae-backdrop"></div>
      <aside id="ae-panel" aria-label="Apify earnings dashboard" aria-hidden="true">
        <header class="ae-panel-header">
          <div class="ae-brand"><div class="ae-logo" aria-hidden="true">${LOGO_MARK}</div><div><strong>Actor Analytics</strong><span>by MintAPI</span></div></div>
          <div class="ae-panel-actions">
            <div class="ae-help-wrap">
              <button id="ae-help-toggle" type="button" aria-label="Help, privacy, and contact" title="Help, privacy, and contact" aria-expanded="false" aria-controls="ae-help-popover"><svg viewBox="0 0 20 20" aria-hidden="true"><circle cx="10" cy="10" r="7"/><path d="M8.3 7.7a1.9 1.9 0 0 1 3.5 1c0 1.6-1.8 1.8-1.8 3M10 14.3h.01"/></svg></button>
              <section id="ae-help-popover" class="ae-help-popover" aria-label="Privacy and help" hidden>
                <header><div><strong>Privacy &amp; help</strong><span>Version ${escapeHtml(chrome.runtime.getManifest().version)}</span></div><span class="ae-help-local"><i></i>Local-only</span></header>
                <div class="ae-help-status"><strong>No telemetry or tracking</strong><span>Your analytics are never sent to the developer or an analytics service.</span></div>
                <dl class="ae-help-facts">
                  <div><dt>Where it runs</dt><dd>Only on console.apify.com</dd></div>
                  <div><dt>Analytics requests</dt><dd>Apify Console backend only</dd></div>
                  <div><dt>Browser permission</dt><dd>Local storage only</dd></div>
                  <div><dt>What is stored</dt><dd>Normalized dashboard data on this device</dd></div>
                  <div><dt>Authentication</dt><dd>Uses the active Apify session in memory; tokens and headers are not persisted</dd></div>
                </dl>
                <a class="ae-help-contact" href="${SUPPORT_URL}" target="_blank" rel="noopener noreferrer">Help &amp; contact <span>↗</span></a>
                <p>The external support page opens only when you click the link above.</p>
              </section>
            </div>
            <button id="ae-fullscreen-toggle" type="button" aria-label="Enter fullscreen analysis" title="Enter fullscreen analysis"></button>
            <button id="ae-close" type="button" aria-label="Close dashboard">×</button>
          </div>
        </header>
        <main id="ae-panel-content"></main>
      </aside>
      <div id="ae-bar-tooltip" role="tooltip" hidden></div>`;
    document.documentElement.appendChild(root);
    syncApifyTheme(root);

    root.querySelector("#ae-launcher").addEventListener("click", () => setPanel(true));
    root.querySelector("#ae-help-toggle").addEventListener("click", () => {
      const pickerWasOpen = actorPickerOpen;
      actorPickerOpen = false;
      setHelpOpen(!helpOpen, root);
      if (pickerWasOpen) render();
    });
    root.querySelector("#ae-fullscreen-toggle").addEventListener("click", () => setPanelFullscreen(!panelFullscreen));
    root.querySelector("#ae-close").addEventListener("click", () => setPanel(false));
    root.querySelector("#ae-backdrop").addEventListener("click", () => setPanel(false));
    root.addEventListener("click", (event) => {
      if (!(event.target instanceof Element)) return;
      let needsRender = false;
      if (actorPickerOpen && !event.target.closest(".ae-actor-picker")) {
        actorPickerOpen = false;
        needsRender = true;
      }
      if (helpOpen && !event.target.closest(".ae-help-wrap")) setHelpOpen(false, root);
      if (needsRender) render();
    });
    const panelContent = root.querySelector("#ae-panel-content");
    panelContent.addEventListener("pointerdown", () => {
      dashboardPointerActive = true;
    }, true);
    const releaseDashboardPointer = () => {
      window.setTimeout(() => {
        dashboardPointerActive = false;
      }, 0);
    };
    window.addEventListener("pointerup", releaseDashboardPointer, true);
    window.addEventListener("pointercancel", releaseDashboardPointer, true);
    panelContent.addEventListener("click", (event) => {
      if (!(event.target instanceof Element)) return;
      const control = event.target.closest("[data-ae-view], [data-ae-go-to]");
      if (!control || !panelContent.contains(control)) return;
      activateDashboardView(control.dataset.aeView || control.dataset.aeGoTo);
    });
    document.addEventListener("keydown", (event) => {
      if (event.key !== "Escape" || !panelOpen) return;
      if (helpOpen) {
        setHelpOpen(false);
        return;
      }
      if (actorPickerOpen) {
        actorPickerOpen = false;
        render();
        return;
      }
      if (panelFullscreen) setPanelFullscreen(false);
      else setPanel(false);
    });
    updateFullscreenControl(root);
    return root;
  }

  function ensurePinnedLauncher() {
    const header = document.querySelector('[data-test="chart-wrapper"] [data-test="card-header"]');
    const root = document.getElementById(UI_ID);
    if (!header || !root) {
      root?.classList.remove("ae-inline-mounted");
      return;
    }

    let launcher = document.getElementById("ae-inline-launcher");
    if (!launcher || !launcher.isConnected) {
      launcher = document.createElement("button");
      launcher.id = "ae-inline-launcher";
      launcher.type = "button";
      launcher.setAttribute("aria-label", "Open advanced Actor analytics");
      launcher.title = "Open advanced Actor analytics";
      launcher.innerHTML = `${LOGO_MARK}<span>Analytics</span>`;
      launcher.addEventListener("click", () => setPanel(true));
      header.appendChild(launcher);
    }
    root.classList.add("ae-inline-mounted");
  }

  function setPanel(open) {
    panelOpen = open;
    if (!open) actorPickerOpen = false;
    const root = ensureUi();
    if (!root) return;
    if (!open) setHelpOpen(false, root);
    root.classList.toggle("ae-open", open);
    root.querySelector("#ae-panel").setAttribute("aria-hidden", String(!open));
    if (open) render();
  }

  function updateFullscreenControl(root = document.getElementById(UI_ID)) {
    if (!root) return;
    root.classList.toggle("ae-fullscreen", panelFullscreen);
    const button = root.querySelector("#ae-fullscreen-toggle");
    if (!button) return;
    const label = panelFullscreen ? "Minimize to side panel" : "Enter fullscreen analysis";
    button.setAttribute("aria-label", label);
    button.title = label;
    button.setAttribute("aria-pressed", String(panelFullscreen));
    button.innerHTML = panelFullscreen
      ? '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M7.5 3v4.5H3M12.5 3v4.5H17M17 12.5h-4.5V17M3 12.5h4.5V17"/></svg>'
      : '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M7 3H3v4M13 3h4v4M17 13v4h-4M3 13v4h4"/></svg>';
  }

  function setHelpOpen(open, root = document.getElementById(UI_ID)) {
    helpOpen = Boolean(open);
    if (!root) return;
    const button = root.querySelector("#ae-help-toggle");
    const popover = root.querySelector("#ae-help-popover");
    button?.setAttribute("aria-expanded", String(helpOpen));
    if (popover) popover.hidden = !helpOpen;
  }

  function setPanelFullscreen(fullscreen) {
    panelFullscreen = Boolean(fullscreen);
    updateFullscreenControl(ensureUi());
  }

  function activateDashboardView(view) {
    if (!["overview", "daily", "runs", "users", "actors", "quality", "acquisition"].includes(view)) return;
    activeView = view;
    actorPickerOpen = false;
    const data = selectedMonth ? months[selectedMonth] : null;
    if (view === "quality") {
      if (qualityData().actorBreakdown.actors.some((actor) => !actorQuality[actor.id])) requestQuality();
    }
    if (view === "runs" && timeframe === "month") requestSharedRuns(data);
    render();
  }

  function positionBarTooltip(event, tooltip) {
    const gap = 14;
    const width = tooltip.offsetWidth || 330;
    const height = tooltip.offsetHeight || 300;
    let left = event.clientX + gap;
    let top = event.clientY + gap;
    if (left + width > window.innerWidth - 10) left = event.clientX - width - gap;
    if (top + height > window.innerHeight - 10) top = Math.max(10, event.clientY - height - gap);
    tooltip.style.left = `${Math.max(10, left)}px`;
    tooltip.style.top = `${Math.max(10, top)}px`;
  }

  function showBarTooltip(event, payload, tooltip) {
    const total = number(payload.total);
    const valueFormatter = payload.kind === "money" ? money : integer;
    const dateLabel = new Date(`${payload.date}T00:00:00`).toLocaleDateString("en-US",
      payload.monthly ? { month: "long", year: "numeric" } : { weekday: "short", month: "short", day: "numeric" });
    const rows = Array.isArray(payload.items) ? payload.items.map((item, index) => {
      const share = total ? number(item.value) / total : 0;
      return `<div class="ae-tooltip-row">
        <span class="ae-tooltip-rank">${index + 1}</span>
        <i style="background:${escapeHtml(item.color)}"></i>
        <strong title="${escapeHtml(item.name)}">${escapeHtml(item.name)}</strong>
        <span>${percent(share)}</span>
        <b>${escapeHtml(valueFormatter(item.value))}</b>
      </div>`;
    }).join("") : "";

    const contributorCount = number(payload.contributorCount ?? payload.items?.length);
    tooltip.innerHTML = `<div class="ae-tooltip-header"><div><span>${escapeHtml(dateLabel)}</span><strong>${escapeHtml(payload.label)}</strong></div><div><span>Total</span><strong>${escapeHtml(valueFormatter(total))}</strong></div></div><div class="ae-tooltip-columns"><span>Actor</span><span>Share</span><span>Value</span></div><div class="ae-tooltip-list">${rows || `<div class="ae-tooltip-empty">${payload.unavailable ? "Month data not available" : "No activity"}</div>`}</div><div class="ae-tooltip-footer">${integer(contributorCount)} contributing Actors · ranked for this ${payload.monthly ? "month" : "day"}</div>`;
    tooltip.hidden = false;
    positionBarTooltip(event, tooltip);
  }

  function setStackLegendHighlight(chart, actorId = "") {
    if (!chart) return;
    const hasHighlight = Boolean(actorId);
    chart.classList.toggle("ae-stack-highlight-active", hasHighlight);
    chart.querySelectorAll("[data-ae-stack-actor]").forEach((segment) => {
      const selected = hasHighlight && segment.dataset.aeStackActor === actorId;
      segment.classList.toggle("ae-stack-highlighted", selected);
      segment.classList.toggle("ae-stack-dimmed", hasHighlight && !selected);
    });
    const valueLabels = new Map();
    chart.querySelectorAll("[data-ae-stack-value-label]").forEach((label) => {
      label.textContent = "";
      label.classList.remove("ae-stack-highlighted");
      valueLabels.set(label.dataset.aeStackValueLabel, label);
    });
    if (hasHighlight) {
      chart.querySelectorAll("[data-ae-stack-actor]").forEach((segment) => {
        if (segment.dataset.aeStackActor !== actorId) return;
        const label = valueLabels.get(segment.dataset.aeStackDay);
        if (!label) return;
        label.textContent = segment.dataset.aeStackDisplay || "";
        label.classList.add("ae-stack-highlighted");
      });
    }
    chart.querySelectorAll("[data-ae-legend-actor]").forEach((legendItem) => {
      const selected = hasHighlight && legendItem.dataset.aeLegendActor === actorId;
      legendItem.classList.toggle("ae-stack-highlighted", selected);
      legendItem.classList.toggle("ae-stack-dimmed", hasHighlight && !selected);
    });
  }

  function restoreStackLegendHighlight(chart) {
    const activeItem = chart?.querySelector("[data-ae-legend-actor]:hover")
      || chart?.querySelector("[data-ae-legend-actor]:focus");
    setStackLegendHighlight(chart, activeItem?.dataset.aeLegendActor || "");
  }

  function showPulseTooltip(event, payload, tooltip) {
    const dateLabel = new Date(`${payload.date}T12:00:00`).toLocaleDateString("en-US", {
      weekday: "long",
      month: "short",
      day: "numeric",
    });
    const movement = (value, previousValue) => value === null || value === undefined
      ? `<small class="ae-muted">${previousValue === 0 ? "Prior day was $0" : "First reported day"}</small>`
      : `<small class="${value >= 0 ? "ae-up" : "ae-down"}">${value >= 0 ? "↑" : "↓"} ${Math.abs(value * 100).toFixed(1)}% vs prior day</small>`;
    tooltip.innerHTML = `<div class="ae-tooltip-header"><div><span>${escapeHtml(dateLabel)}</span><strong>Daily financial trend</strong></div><div><span>Margin</span><strong>${escapeHtml(percent(payload.margin))}</strong></div></div>
      <div class="ae-pulse-tooltip-grid">
        <div><span>Revenue</span><strong>${escapeHtml(money(payload.revenueUsd))}</strong>${movement(payload.revenueChange, payload.previousRevenueUsd)}</div>
        <div><span>Net profit</span><strong>${escapeHtml(money(payload.profitUsd))}</strong>${movement(payload.profitChange, payload.previousProfitUsd)}</div>
        <div><span>Costs</span><strong>${escapeHtml(money(payload.costUsd))}</strong><small>Revenue minus profit</small></div>
        <div><span>Profit margin</span><strong>${escapeHtml(percent(payload.margin))}</strong><small>Profit ÷ revenue</small></div>
      </div>
      <div class="ae-tooltip-footer">Daily totals across the currently selected Actors</div>`;
    tooltip.hidden = false;
    positionBarTooltip(event, tooltip);
  }

  function render() {
    backgroundRenderPending = false;
    if (backgroundRenderTimer !== null) {
      window.clearTimeout(backgroundRenderTimer);
      backgroundRenderTimer = null;
    }
    const root = ensureUi();
    if (!root) return;
    const keys = Object.keys(months).sort();
    if (!selectedMonth || !months[selectedMonth]) {
      const currentMonth = localDateKey().slice(0, 7);
      selectedMonth = months[currentMonth] ? currentMonth : keys.at(-1) || null;
    }
    const data = timeframe === "range" ? rangeData() : activeView === "quality" ? qualityData() : selectedMonth ? (timeframe === "year" ? yearlyData(yearlySelection || selectedMonth.slice(0, 4)) : months[selectedMonth]) : null;
    if (panelOpen && timeframe === "month" && (activeView === "overview" || activeView === "actors") && data?.month) {
      const comparisonKey = offsetMonth(data.month, -1);
      const comparisonData = months[comparisonKey];
      const comparisonReady = Array.isArray(comparisonData?.daily)
        && Array.isArray(comparisonData?.actorBreakdown?.actors);
      const comparisonStatus = monthLoadStatus[comparisonKey]?.status;
      if (!comparisonReady && comparisonStatus !== "loading" && comparisonStatus !== "error") {
        comparisonMonthRequest = { target: comparisonKey, returnTo: data.month };
        monthLoadStatus[comparisonKey] = { status: "loading", message: "" };
        window.postMessage({ source: MESSAGE_SOURCE, type: "REQUEST_MONTH", month: `${comparisonKey}-01`, purpose: "comparison" }, window.location.origin);
      }
    }
    if (panelOpen && activeView === "acquisition") requestMarketing(data);
    if (panelOpen && timeframe === "year" && activeView === "actors" && data) {
      requestYearMonths(String(Number(data.month.slice(0, 4)) - 1), { missingOnly: true });
    }
    if (panelOpen && timeframe === "month" && activeView === "runs") requestSharedRuns(data);
    const content = root.querySelector("#ae-panel-content");
    const barTooltip = root.querySelector("#ae-bar-tooltip");
    if (barTooltip) barTooltip.hidden = true;
    const focused = content.contains(document.activeElement) ? document.activeElement : null;
    const pickerScroll = content.querySelector(".ae-picker-list")?.scrollTop || 0;
    if (!actorPickerOpen) actorQuery = "";
    content.innerHTML = dashboardMarkup(data);
    const pickerList = content.querySelector(".ae-picker-list");
    const search = content.querySelector("#ae-actor-search");
    const matchButton = content.querySelector('[data-ae-actors-action="all"]');
    const clearButton = content.querySelector('[data-ae-actors-action="none"]');
    function filterPicker() {
      const query = actorQuery.trim().toLowerCase();
      let matches = 0;
      for (const label of pickerList.querySelectorAll("[data-ae-actor-label]")) {
        label.hidden = !label.dataset.aeActorLabel.includes(query);
        if (!label.hidden) matches++;
      }
      matchButton.textContent = query ? `Select matches (${matches})` : "Select all";
      clearButton.textContent = query ? "Clear matches" : "Clear";
      matchButton.disabled = clearButton.disabled = !matches;
    }
    if (search) {
      search.value = actorQuery;
      filterPicker();
      pickerList.scrollTop = pickerScroll;
      search.addEventListener("input", () => { actorQuery = search.value; filterPicker(); });
    }
    if (focused?.id) content.querySelector("#" + CSS.escape(focused.id))?.focus({ preventScroll: true });
    else if (focused?.dataset.aeActorId || focused?.dataset.aeLegendActor) {
      const attribute = focused.dataset.aeActorId ? "data-ae-actor-id" : "data-ae-legend-actor";
      const section = focused.closest("[data-ae-section]")?.dataset.aeSection;
      const container = section ? content.querySelector(`[data-ae-section="${section}"]`) : content;
      container?.querySelector(`[${attribute}="${CSS.escape(focused.getAttribute(attribute))}"]`)?.focus({ preventScroll: true });
    }
    const filteredOverview = data ? overviewForSelection(data) : null;
    const actorRevenue = selectedActors(data).reduce((sum, actor) => sum + actor.revenueUsd, 0);
    root.querySelector("#ae-launcher-label").textContent = filteredOverview?.total
      ? compactMoney(filteredOverview.total.revenueUsd)
      : Number.isFinite(actorRevenue) ? compactMoney(actorRevenue) : "Earnings";
    ensurePinnedLauncher();

    content.querySelector("#ae-timeframe")?.addEventListener("change", (event) => {
      timeframe = event.target.value;
      if (timeframe === "range") {
        const month = selectedMonth || localDateKey().slice(0, 7);
        const lastDay = localDateKey(new Date(Number(month.slice(0, 4)), Number(month.slice(5)), 0));
        dateRange ||= { start: month + "-01", end: lastDay < localDateKey() ? lastDay : localDateKey() };
        rangeDraft = { ...dateRange };
        if (activeView !== "daily") activeView = "overview";
        requestRangeData();
      }
      if (timeframe === "year") {
        if (!["daily", "runs", "users", "actors", "quality", "acquisition"].includes(activeView)) activeView = "daily";
        loadYear(content.querySelector("#ae-year-number")?.value || dateRange?.end.slice(0, 4) || localDateKey().slice(0, 4));
      }
      render();
    });
    const rangeForm = content.querySelector("#ae-range-form");
    if (rangeForm) {
      const start = rangeForm.querySelector("#ae-range-start");
      const end = rangeForm.querySelector("#ae-range-end");
      rangeForm.addEventListener("input", () => {
        rangeDraft = { start: start.value, end: end.value };
        end.min = start.value;
      });
      rangeForm.addEventListener("submit", (event) => {
        event.preventDefault();
        dateRange = { start: start.value, end: end.value };
        requestRangeData();
        render();
      });
    }
    content.querySelector("#ae-load-month")?.addEventListener("click", () => {
      const monthNumber = content.querySelector("#ae-month-number")?.value;
      const yearNumber = content.querySelector("#ae-year-number")?.value;
      if (timeframe === "year") {
        loadYear(yearNumber);
        render();
        return;
      }
      const key = `${yearNumber}-${monthNumber}`;
      if (!/^\d{4}-\d{2}$/.test(key)) return;
      comparisonMonthRequest = null;
      pendingMonth = key;
      if (months[key]) selectedMonth = key;
      window.postMessage({ source: MESSAGE_SOURCE, type: "REQUEST_MONTH", month: `${key}-01` }, window.location.origin);
      render();
    });
    content.querySelectorAll("[data-ae-load-year-comparison]").forEach((button) => {
      button.addEventListener("click", () => {
        requestYearMonths(button.dataset.aeLoadYearComparison);
        render();
      });
    });
    content.querySelectorAll("[data-ae-load-comparison]").forEach((button) => {
      button.addEventListener("click", (event) => {
        const key = event.currentTarget.dataset.aeLoadComparison;
        if (!/^\d{4}-\d{2}$/.test(key)) return;
        comparisonMonthRequest = { target: key, returnTo: data.month };
        monthLoadStatus[key] = { status: "loading", message: "" };
        window.postMessage({ source: MESSAGE_SOURCE, type: "REQUEST_MONTH", month: `${key}-01`, purpose: "comparison" }, window.location.origin);
        render();
      });
    });
    content.querySelector("#ae-actor-picker-button")?.addEventListener("click", () => {
      actorPickerOpen = !actorPickerOpen;
      render();
    });
    content.querySelectorAll("[data-ae-actors-action]").forEach((button) => {
      button.addEventListener("click", () => {
        const select = button.dataset.aeActorsAction === "all";
        if (actorQuery.trim()) {
          selectedActorIds ??= new Set(data.actorBreakdown.actors.map(actor => actor.id));
          pickerList.querySelectorAll("label:not([hidden]) [data-ae-actor-id]").forEach(input => {
            if (select) selectedActorIds.add(input.dataset.aeActorId);
            else selectedActorIds.delete(input.dataset.aeActorId);
          });
        } else selectedActorIds = select ? null : new Set();
        actorPickerOpen = true;
        render();
      });
    });
    content.querySelectorAll("[data-ae-actor-id]").forEach((checkbox) => {
      checkbox.addEventListener("change", () => {
        const allIds = (data?.actorBreakdown?.actors || []).map((actor) => actor.id);
        if (selectedActorIds === null) selectedActorIds = new Set(allIds);
        if (checkbox.checked) selectedActorIds.add(checkbox.dataset.aeActorId);
        else selectedActorIds.delete(checkbox.dataset.aeActorId);
        if (allIds.every(id => selectedActorIds.has(id))) selectedActorIds = null;
        actorPickerOpen = true;
        render();
      });
    });
    content.querySelector("[data-ae-quality-refresh]")?.addEventListener("click", () => {
      requestQuality();
    });
    content.querySelectorAll("[data-ae-quality-toggle]").forEach((button) => {
      button.addEventListener("click", () => {
        const actorId = button.dataset.aeQualityToggle;
        if (expandedQualityActorIds.has(actorId)) expandedQualityActorIds.delete(actorId);
        else expandedQualityActorIds.add(actorId);
        render();
      });
    });
    content.querySelector("[data-ae-marketing-refresh]")?.addEventListener("click", () => {
      requestMarketing(data, { force: true });
    });
    content.querySelectorAll("[data-ae-marketing-toggle]").forEach((button) => {
      button.addEventListener("click", () => {
        const actorId = button.dataset.aeMarketingToggle;
        if (expandedMarketingActorIds.has(actorId)) expandedMarketingActorIds.delete(actorId);
        else expandedMarketingActorIds.add(actorId);
        render();
      });
    });
    content.querySelectorAll("[data-ae-metric]").forEach((button) => {
      button.addEventListener("click", () => {
        dailyMetric = button.dataset.aeMetric;
        render();
      });
    });
    content.querySelectorAll("[data-ae-health]").forEach((button) => {
      button.addEventListener("click", () => {
        healthMetric = button.dataset.aeHealth;
        render();
      });
    });
    content.querySelectorAll("[data-ae-run-metric]").forEach((button) => {
      button.addEventListener("click", () => {
        runMetric = button.dataset.aeRunMetric;
        render();
      });
    });
    content.querySelectorAll("[data-ae-inspector-status]").forEach((button) => {
      button.addEventListener("click", () => {
        runInspectorStatus = button.dataset.aeInspectorStatus;
        render();
      });
    });
    content.querySelector("[data-ae-shared-runs-refresh]")?.addEventListener("click", () => {
      if (!data?.month) return;
      requestSharedRuns(data, { force: true, immediate: true });
      render();
    });
    content.querySelectorAll("[data-ae-user-metric]").forEach((button) => {
      button.addEventListener("click", () => {
        userMetric = button.dataset.aeUserMetric;
        render();
      });
    });
    content.querySelectorAll("[data-ae-bar-tooltip]").forEach((hitArea) => {
      let payload;
      try {
        payload = JSON.parse(hitArea.dataset.aeBarTooltip);
      } catch {
        return;
      }
      hitArea.addEventListener("mouseenter", (event) => showBarTooltip(event, payload, barTooltip));
      hitArea.addEventListener("mousemove", (event) => positionBarTooltip(event, barTooltip));
      hitArea.addEventListener("mouseleave", () => { barTooltip.hidden = true; });
    });
    content.querySelector("[data-ae-clear-legend]")?.addEventListener("click", () => {
      earningsSelection.clear();
      render();
    });
    content.querySelectorAll(".ae-earnings-actor").forEach(button => {
      button.addEventListener("click", () => {
        const id = button.dataset.aeLegendActor;
        if (!earningsSelection.delete(id)) earningsSelection.add(id);
        render();
      });
    });
    content.querySelectorAll("[data-ae-legend-actor]").forEach((legendItem) => {
      const chart = legendItem.closest(".ae-daily-chart-wrap");
      if (chart.hasAttribute("data-ae-selected-bars")) return;
      legendItem.addEventListener("mouseenter", () => {
        setStackLegendHighlight(chart, legendItem.dataset.aeLegendActor);
      });
      legendItem.addEventListener("mouseleave", () => restoreStackLegendHighlight(chart));
      legendItem.addEventListener("focus", () => {
        setStackLegendHighlight(chart, legendItem.dataset.aeLegendActor);
      });
      legendItem.addEventListener("blur", () => restoreStackLegendHighlight(chart));
    });
    content.querySelectorAll("[data-ae-legend-toggle]").forEach((button) => {
      button.addEventListener("click", () => {
        const chartKey = button.dataset.aeLegendToggle;
        if (expandedChartLegends.has(chartKey)) expandedChartLegends.delete(chartKey);
        else expandedChartLegends.add(chartKey);
        render();
      });
    });
    content.querySelectorAll("[data-ae-pulse-tooltip]").forEach((hitArea) => {
      let payload;
      try {
        payload = JSON.parse(hitArea.dataset.aePulseTooltip);
      } catch {
        return;
      }
      hitArea.addEventListener("mouseenter", (event) => showPulseTooltip(event, payload, barTooltip));
      hitArea.addEventListener("mousemove", (event) => positionBarTooltip(event, barTooltip));
      hitArea.addEventListener("mouseleave", () => { barTooltip.hidden = true; });
    });
  }

  window.addEventListener("message", (event) => {
    if (event.source !== window || event.origin !== window.location.origin) return;
    if (event.data?.source !== MESSAGE_SOURCE) return;
    if (event.data?.type === "PROFIT_MARGIN_DATA") {
      const monthData = normalizePayload(event.data.payload, event.data.month);
      if (monthData && !event.data.background) {
        const comparisonKey = offsetMonth(monthData.month, -1);
        if (monthLoadStatus[comparisonKey]?.status === "error") delete monthLoadStatus[comparisonKey];
      }
      if (monthData) void saveProfitMonth(monthData, { background: Boolean(event.data.background) });
    } else if (event.data?.type === "ACTOR_BREAKDOWN_DATA") {
      const breakdown = normalizeActorBreakdown(event.data.payload, event.data.month);
      if (breakdown) void saveActorBreakdown(breakdown, { background: Boolean(event.data.background) });
    } else if (event.data?.type === "ACTOR_DAILY_DATA") {
      const daily = normalizeActorDaily(event.data.payload);
      if (daily) void saveActorDaily(event.data.month, event.data.actorId, daily);
    } else if (event.data?.type === "ACTOR_DAILY_STATUS") {
      const key = String(event.data.month || "").slice(0, 7);
      if (key) {
        dailyLoadStatus[key] = {
          status: event.data.status,
          completed: number(event.data.completed),
          total: number(event.data.total),
          message: String(event.data.message || ""),
        };
        scheduleRender();
      }
    } else if (event.data?.type === "ACTOR_RUN_DAILY_DATA") {
      const daily = normalizeActorRunDaily(event.data.payload);
      if (daily) void saveActorRunDaily(event.data.month, event.data.actorId, daily);
    } else if (event.data?.type === "ACTOR_RUN_DAILY_STATUS") {
      const key = String(event.data.month || "").slice(0, 7);
      if (key) {
        runLoadStatus[key] = {
          status: event.data.status,
          completed: number(event.data.completed),
          total: number(event.data.total),
          message: String(event.data.message || ""),
        };
        scheduleRender();
      }
    } else if (event.data?.type === "SHARED_RUNS_DATA") {
      const key = String(event.data.month || "").slice(0, 7);
      const runStatus = String(event.data.runStatus || "FAILED");
      const querySignature = String(event.data.querySignature || "all");
      const payload = normalizeSharedRuns({ ...event.data.payload, querySignature, runStatus });
      if (key && payload) {
        const cacheKey = sharedRunsCacheKey(key, querySignature, runStatus);
        sharedRunsByMonth[cacheKey] = payload;
        sharedRunsLoadStatus[cacheKey] = { status: "complete", message: "", querySignature, runStatus };
        scheduleRender();
      }
    } else if (event.data?.type === "SHARED_RUNS_STATUS") {
      const key = String(event.data.month || "").slice(0, 7);
      if (key) {
        const querySignature = String(event.data.querySignature || "all");
        const runStatus = String(event.data.runStatus || "FAILED");
        const cacheKey = sharedRunsCacheKey(key, querySignature, runStatus);
        sharedRunsLoadStatus[cacheKey] = {
          status: String(event.data.status || "error"),
          message: String(event.data.message || ""),
          querySignature,
          runStatus,
        };
        scheduleRender();
      }
    } else if (event.data?.type === "ACTOR_USER_DAILY_DATA") {
      const daily = normalizeActorUserDaily(event.data.payload);
      if (daily) void saveActorUserDaily(event.data.month, event.data.actorId, daily);
    } else if (event.data?.type === "ACTOR_USER_DAILY_STATUS") {
      const key = String(event.data.month || "").slice(0, 7);
      if (key) {
        userLoadStatus[key] = {
          status: event.data.status,
          completed: number(event.data.completed),
          total: number(event.data.total),
          message: String(event.data.message || ""),
        };
        scheduleRender();
      }
    } else if (event.data?.type === "ACTOR_QUALITY_DATA") {
      const quality = normalizeActorQuality(event.data.payload, event.data.actorId);
      if (quality) void saveActorQuality(quality);
    } else if (event.data?.type === "ACTOR_QUALITY_STATUS") {
      const key = String(event.data.month || "").slice(0, 7);
      if (key) {
        qualityLoadStatus[key] = {
          status: event.data.status,
          completed: number(event.data.completed),
          total: number(event.data.total),
          message: String(event.data.message || ""),
        };
        scheduleRender();
      }
    } else if (event.data?.type === "ACTOR_MARKETING_DATA") {
      const marketing = normalizeActorMarketing(event.data.payload, event.data.actorId, event.data.error);
      if (marketing) void saveActorMarketing(event.data.month, event.data.actorId, marketing);
    } else if (event.data?.type === "ACTOR_MARKETING_STATUS") {
      const key = String(event.data.month || "").slice(0, 7);
      if (key) {
        marketingLoadStatus[key] = {
          status: event.data.status,
          completed: number(event.data.completed),
          total: number(event.data.total),
          failed: number(event.data.failed),
          message: String(event.data.message || ""),
        };
        scheduleRender();
      }
    } else if (event.data?.type === "MONTH_LOAD_STATUS") {
      const key = String(event.data.month || "").slice(0, 7);
      if (key) {
        monthLoadStatus[key] = {
          status: event.data.status,
          message: String(event.data.message || ""),
        };
        const isComparison = event.data.purpose === "comparison" || comparisonMonthRequest?.target === key;
        if (isComparison && (event.data.status === "complete" || event.data.status === "error")) {
          const returnTo = comparisonMonthRequest?.returnTo;
          if (returnTo && months[returnTo]) selectedMonth = returnTo;
          comparisonMonthRequest = null;
        } else if (event.data.status === "complete" && !["range", "year"].includes(event.data.purpose)) {
          selectedMonth = key;
          pendingMonth = null;
        }
        if (rangeRequest === key && ["complete", "error"].includes(event.data.status)) {
          rangeRequest = null;
          if (event.data.purpose !== "range" && event.data.status === "complete") rangeQueue.unshift(key);
          loadNextRangeMonth();
        }
        scheduleRender();
      }
    }
  });

  chrome.storage.local.get([STORAGE_KEY, QUALITY_STORAGE_KEY]).then((result) => {
    const storedMonths = result[STORAGE_KEY] && typeof result[STORAGE_KEY] === "object"
      ? result[STORAGE_KEY]
      : {};
    const cleaned = cleanStoredActorDailySeries(storedMonths);
    months = cleaned.months;
    if (cleaned.changed) void chrome.storage.local.set({ [STORAGE_KEY]: months });
    actorQuality = result[QUALITY_STORAGE_KEY] && typeof result[QUALITY_STORAGE_KEY] === "object"
      ? result[QUALITY_STORAGE_KEY]
      : {};
    render();
  });

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", render, { once: true });
  } else {
    render();
  }

  if (typeof MutationObserver !== "undefined") {
    let pinUpdateScheduled = false;
    const observer = new MutationObserver(() => {
      if (pinUpdateScheduled) return;
      pinUpdateScheduled = true;
      window.requestAnimationFrame(() => {
        pinUpdateScheduled = false;
        syncApifyTheme();
        ensurePinnedLauncher();
      });
    });
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["class", "style", "data-theme", "data-color-scheme"],
      childList: true,
      subtree: true,
    });
  }
})();
