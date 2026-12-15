/**
 * Item-race (道具赛) slots and boosters on the AL vehicle.
 *
 * Item races reuse `runtime.speedSlots` as the item slot store, sized by the
 * kart's `itemSlotCapacity` and holding original item indices (-1 empty). The
 * server is the authority for the slot contents; the item controller mirrors
 * every reply through `setItemSlots`. Drift never creates boosters in item
 * races; a booster comes only from the booster item (`startItemBooster`).
 */
import { VehicleItemEffects, type ItemEffectVehicle } from "./item-effects";
/** Item index of the booster item (`item.rho/booster`, also the speed nitro slot). */
export declare const ITEM_BOOSTER_INDEX = 6;
export declare const EMPTY_ITEM_SLOT = -1;
export interface ItemModeTuning {
    itemSlotCapacity?: number;
    /** Booster item (6); flying pets of tune group 204 already add their 250 ms here. */
    itemBoosterTime?: number;
    /** Special booster (31 animalBooster, `AnimalBoosterTime`). */
    animalBoosterTime?: number;
    /** Super shield (18 superShield) boost (`SuperBoosterTime`). */
    superBoosterTime?: number;
    normalBoosterTime: number;
}
/**
 * Which tuning time an item boost runs for: the booster item (`itemBoosterTime`),
 * the special booster 31 (`animalBoosterTime`) or the super shield 18
 * (`superBoosterTime`); ITEM_MODE.md C.4.
 */
export type ItemBoosterKind = "item" | "animal" | "super";
export declare const ITEM_BOOSTER_KINDS: readonly ItemBoosterKind[];
export interface ItemBoosterOptions {
    /** Run for this many ms instead of the tuning time (siren 警灯: its `Use.life`). */
    durationMs?: number;
}
/** The duration of an item boost of `kind` on this kart, in ms. */
export declare function itemBoosterDurationMs(tuning: ItemModeTuning, kind?: ItemBoosterKind): number;
export interface ItemModeVehicle extends ItemEffectVehicle {
    itemMode: boolean;
    itemEffects?: VehicleItemEffects;
    tuning: ItemModeTuning & ItemEffectVehicle["tuning"];
    runtime: ItemEffectVehicle["runtime"] & {
        speedSlots: number[];
        speedSlotDisabled: boolean[];
        raceMotionLocked: boolean;
        dualActiveSpeedLocked: boolean;
        resultBoosterCount: number;
    };
    state: ItemEffectVehicle["state"] & {
        nitro: number;
    };
}
/**
 * Two slots, or three for karts whose `ItemSlotCapacity` is 3 (server clamps
 * to 2..3). One only for a 驾照考试 step with itemSlotCnt 1, whose race sets
 * it on the spec (no kart has 1).
 */
export declare function itemSlotCapacityFor(tuning: {
    itemSlotCapacity?: number;
}): 1 | 2 | 3;
/** Turn an AL instance into an item-race vehicle; idempotent. */
export declare function installVehicleItemMode(vehicle: ItemModeVehicle): void;
export declare function vehicleItemSlotCapacity(vehicle: Pick<ItemModeVehicle, "itemMode" | "tuning">): number;
/** Mirror the server's slot list; missing trailing slots are empty. */
export declare function setVehicleItemSlots(vehicle: ItemModeVehicle, slots: readonly number[]): void;
/** The live slot list (index 0 is used first). Do not mutate it. */
export declare function vehicleItemSlots(vehicle: Pick<ItemModeVehicle, "itemMode" | "runtime">): readonly number[];
/**
 * Apply a used booster item: physics state 3 (the ordinary booster state, so
 * the existing flame, sound and remote `boosterState` follow) for the kind's
 * tuning time (`itemBoosterTime`, `animalBoosterTime`, `superBoosterTime`) or
 * `options.durationMs`. Every kind uses the item booster factor
 * (`boostAccelFactorOnlyItem`, the kart XML `BoosterAccelFactorItem`). The
 * item was already spent on the server, so unlike the nitro slot this does not
 * require forward input or an idle physics state.
 */
export declare function startVehicleItemBooster(vehicle: ItemModeVehicle, kind?: ItemBoosterKind, options?: ItemBoosterOptions): boolean;
/**
 * End a booster item the server refused (ITEM_LOCKED, INVALID_TARGET…): the
 * item controller starts the booster on the key press, before the reply, and
 * takes it back on a rejection so the item cannot boost twice. Only the item
 * booster state ends; it no longer counts as a used booster.
 */
export declare function cancelVehicleItemBooster(vehicle: ItemModeVehicle): boolean;
