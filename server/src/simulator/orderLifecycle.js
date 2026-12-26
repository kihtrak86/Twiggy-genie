export const ORDER_LIFECYCLE_STAGES = [
    'PLACED',
    'ACCEPTED',
    'PREPARING',
    'OUT_FOR_DELIVERY',
    'DELIVERED',
];
export const CANCELLABLE_STATUSES = new Set([
    'PLACED',
    'ACCEPTED',
]);
/**
 * Deterministic order lifecycle simulator.
 * Progresses strictly along PLACED -> ACCEPTED -> PREPARING -> OUT_FOR_DELIVERY -> DELIVERED
 * based on elapsed time relative to the order's calculated ETA.
 *
 * Stage thresholds (fraction of total ETA):
 * - PLACED:           0.00 <= progress < 0.10
 * - ACCEPTED:         0.10 <= progress < 0.25
 * - PREPARING:        0.25 <= progress < 0.65
 * - OUT_FOR_DELIVERY: 0.65 <= progress < 1.00
 * - DELIVERED:        progress >= 1.00
 */
const STAGE_THRESHOLDS = [
    { stage: 'PLACED', fraction: 0.0 },
    { stage: 'ACCEPTED', fraction: 0.1 },
    { stage: 'PREPARING', fraction: 0.25 },
    { stage: 'OUT_FOR_DELIVERY', fraction: 0.65 },
    { stage: 'DELIVERED', fraction: 1.0 },
];
export function simulateOrderLifecycle(currentStatus, placedAtIso, etaMinutes, nowMs = Date.now()) {
    const placedMs = new Date(placedAtIso).getTime();
    const safeEta = Math.max(etaMinutes, 10);
    const elapsedMinutes = Math.max(0, (nowMs - placedMs) / 60000);
    const progress = elapsedMinutes / safeEta;
    if (currentStatus === 'CANCELLED') {
        return {
            status: 'CANCELLED',
            elapsed_minutes: Number(elapsedMinutes.toFixed(1)),
            remaining_eta_minutes: 0,
            cancellable: false,
            timeline: STAGE_THRESHOLDS.map(({ stage, fraction }) => ({
                stage,
                completed: stage === 'PLACED',
                estimated_at: new Date(placedMs + fraction * safeEta * 60000).toISOString(),
            })),
        };
    }
    let computedStatus = 'PLACED';
    for (const entry of STAGE_THRESHOLDS) {
        if (progress >= entry.fraction) {
            computedStatus = entry.stage;
        }
    }
    // Never regress a status if manually or previously advanced
    const currentIdx = ORDER_LIFECYCLE_STAGES.indexOf(currentStatus);
    const computedIdx = ORDER_LIFECYCLE_STAGES.indexOf(computedStatus);
    const finalIdx = Math.max(currentIdx, computedIdx);
    const finalStatus = ORDER_LIFECYCLE_STAGES[finalIdx];
    const remainingEta = finalStatus === 'DELIVERED' ? 0 : Math.max(0, Math.ceil(safeEta - elapsedMinutes));
    const timeline = STAGE_THRESHOLDS.map(({ stage, fraction }, idx) => ({
        stage,
        completed: idx <= finalIdx,
        estimated_at: new Date(placedMs + fraction * safeEta * 60000).toISOString(),
    }));
    return {
        status: finalStatus,
        elapsed_minutes: Number(elapsedMinutes.toFixed(1)),
        remaining_eta_minutes: remainingEta,
        cancellable: CANCELLABLE_STATUSES.has(finalStatus),
        timeline,
    };
}
