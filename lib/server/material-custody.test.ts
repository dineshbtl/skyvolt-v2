import { describe, expect, it } from "vitest"
import {
  assertItemsWithinBalance,
  computeCustodyBalances,
  normalizeCustodyItems,
} from "@/lib/server/material-custody"

describe("material custody tracking", () => {
  it("computes remaining quantities and serials across hops", () => {
    const inbound = normalizeCustodyItems([
      { name: "Solar PV Module", qty: 4, unit: "Nos", serialNos: ["PV-1", "PV-2", "PV-3", "PV-4"] },
      { name: "DC Cable", qty: 100, unit: "Mtrs" },
    ])
    const outbound = normalizeCustodyItems([
      { name: "Solar PV Module", qty: 2, unit: "Nos", serialNos: ["PV-1", "PV-3"] },
      { name: "DC Cable", qty: 40, unit: "Mtrs" },
    ])

    const balances = computeCustodyBalances(inbound, outbound)
    const pv = balances.find((b) => b.materialName === "Solar PV Module")!
    const cable = balances.find((b) => b.materialName === "DC Cable")!

    expect(pv.availableQty).toBe(2)
    expect(pv.availableSerials).toEqual(["PV-2", "PV-4"])
    expect(cable.availableQty).toBe(60)
  })

  it("blocks dispatching serials not received by the holder", () => {
    const balances = computeCustodyBalances(
      [{ name: "Inverter", qty: 1, unit: "Nos", serialNos: ["INV-1"] }],
      [],
    )

    expect(() =>
      assertItemsWithinBalance(
        [{ name: "Inverter", qty: 1, unit: "Nos", serialNos: ["INV-999"] }],
        balances,
        "section SEC-1",
      ),
    ).toThrow(/not available/i)
  })

  it("blocks over-dispatching quantity beyond received balance", () => {
    const balances = computeCustodyBalances(
      [{ name: "DC Cable", qty: 20, unit: "Mtrs" }],
      [{ name: "DC Cable", qty: 15, unit: "Mtrs" }],
    )

    expect(() =>
      assertItemsWithinBalance(
        [{ name: "DC Cable", qty: 10, unit: "Mtrs" }],
        balances,
        "village supervisor VS-1",
      ),
    ).toThrow(/insufficient balance/i)
  })

  it("allows valid serial dispatch within received balance", () => {
    const balances = computeCustodyBalances(
      [{ name: "Solar PV Module", qty: 2, unit: "Nos", serialNos: ["PV-10", "PV-11"] }],
      [],
    )

    expect(() =>
      assertItemsWithinBalance(
        [{ name: "Solar PV Module", qty: 1, unit: "Nos", serialNos: ["PV-10"] }],
        balances,
        "village supervisor VS-1",
      ),
    ).not.toThrow()
  })
})
