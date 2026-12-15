/** Action IDs used by the downloaded client and its recorded input events. */
export declare const DrivingAction: {
    readonly SteerLeft: 0;
    readonly SteerRight: 1;
    readonly Forward: 2;
    readonly Reverse: 3;
    readonly Drift: 4;
    readonly UseItemOrBooster: 5;
    readonly ReorderItems: 6;
    readonly SecondaryItem: 7;
    readonly GaugeState: 8;
    readonly DisplayMode: 9;
    readonly Help: 10;
    readonly Reset: 11;
    readonly ModeImpulsePositive: 25;
    readonly ModeImpulseNegative: 26;
};
export interface DrivingInputEvent {
    action: number;
    down: boolean;
    [metadata: string]: unknown;
}
export type DrivingInputEffect = {
    kind: "forward-down" | "forward-up" | "reverse-down" | "reverse-up";
} | {
    kind: "drift-start";
    direction: 1 | -1;
} | {
    kind: "drift-stop";
    active: boolean;
} | {
    kind: "use-item-or-booster" | "reorder-items" | "reset" | "instant-acceleration";
} | {
    kind: "unsupported-action";
    action: number;
    down: boolean;
};
export interface DrivingInputSnapshot {
    forward: number;
    reverse: number;
    steer: number;
    rawSteer: number;
    steeringInverted: boolean;
    rawDriftHeld: boolean;
    derivedDriftHeld: boolean;
    actionMarkerWord: number;
}
export type DrivingInputReporter = (effect: DrivingInputEffect, source: DrivingInputEvent) => void;
/** Set one bit of a mutually exclusive pair while clearing its opposite. */
export declare function setActionBits(word: number, onBit: number, offBit: number, enabled: boolean): number;
/**
 * Combines key/button edges into the snapshot consumed by the driving physics.
 * A snapshot reuses one object, matching the released client's allocation pattern.
 */
export declare class DrivingInputAccumulator {
    leftHeld: boolean;
    rightHeld: boolean;
    rawDriftHeld: boolean;
    derivedDriftHeld: boolean;
    driftStartedThisHold: boolean;
    forwardSource: number;
    reverseSource: number;
    rawSteer: number;
    swapForwardReverse: boolean;
    invertSteering: boolean;
    actionMarkerWord: number;
    forwardBatchGate: boolean;
    forwardBatchDown: boolean;
    driftPressCount: number;
    driftReleaseMarker: boolean;
    readonly snapshotView: DrivingInputSnapshot;
    dispatch(events: Iterable<DrivingInputEvent>, report?: DrivingInputReporter): number;
    cancel(): void;
    snapshot(): DrivingInputSnapshot;
    setForwardReverseSwap(enabled: boolean): void;
    setSteeringInverted(enabled: boolean): void;
    setForwardBatchGate(enabled: boolean): void;
    getForwardBatchState(): {
        gate: boolean;
        down: boolean;
    };
    getDriftEdgeMetadata(): {
        pressCount: number;
        released: boolean;
    };
    dispatchOne(event: DrivingInputEvent, report: DrivingInputReporter): void;
    updateDriftChord(pressed: boolean, report: DrivingInputReporter, source: DrivingInputEvent): void;
    setRawSteer(direction: number): void;
}
export { DrivingAction as l2, DrivingInputAccumulator as sG, setActionBits as Nt };
