import { describe, expect, it } from "vitest"
import {
  solarPanelLineHasAllIdentifiers,
  validateMaterialsList,
  validateRequiredMaterialPhotos,
} from "@/lib/installation-material-validation"

describe("solarPanelLineHasAllIdentifiers", () => {
  it("accepts four barcodes only", () => {
    expect(
      solarPanelLineHasAllIdentifiers({
        panelSerials: ["", "", "", ""],
        panelBarcodes: ["B1", "B2", "B3", "B4"],
      })
    ).toBe(true)
  })

  it("accepts mixed serial and barcode per slot", () => {
    expect(
      solarPanelLineHasAllIdentifiers({
        panelSerials: ["S1", "", "S3", ""],
        panelBarcodes: ["", "B2", "", "B4"],
      })
    ).toBe(true)
  })

  it("rejects when one slot has neither", () => {
    expect(
      solarPanelLineHasAllIdentifiers({
        panelSerials: ["S1", "S2", "", ""],
        panelBarcodes: ["", "", "", ""],
      })
    ).toBe(false)
  })
})

describe("validateMaterialsList", () => {
  it("allows inverter with barcode only", () => {
    expect(
      validateMaterialsList([
        {
          name: "Inverter",
          serialNumber: "",
          barcode: "INV-BC-001",
        },
      ])
    ).toBeNull()
  })

  it("rejects inverter with neither serial nor barcode", () => {
    const msg = validateMaterialsList([
      { name: "Inverter", serialNumber: "", barcode: "  " },
    ])
    expect(msg).toContain("Inverter")
    expect(msg).toContain("serial")
    expect(msg).toContain("barcode")
  })

  it("allows solar PV with barcodes only on all four panels", () => {
    expect(
      validateMaterialsList([
        {
          name: "Solar PV Module",
          serialNumber: "",
          barcode: "",
          panelSerials: ["", "", "", ""],
          panelBarcodes: ["P1", "P2", "P3", "P4"],
        },
      ])
    ).toBeNull()
  })

  it("reports which panel is missing id", () => {
    const msg = validateMaterialsList([
      {
        name: "Solar PV Module",
        serialNumber: "",
        barcode: "",
        panelSerials: ["A", "B", "", ""],
        panelBarcodes: ["", "", "", ""],
      },
    ])
    expect(msg).toContain("panel 3")
  })

  it("still requires serial for mounting structure and structure", () => {
    const msg = validateMaterialsList([
      {
        name: "Mounting Structure",
        serialNumber: "",
        barcode: "ONLY-BC",
      },
    ])
    expect(msg).toContain("Mounting Structure")
    expect(msg).toContain("serial number")
    expect(msg).toContain("barcode-only")

    const msg2 = validateMaterialsList([
      {
        name: "Structure",
        serialNumber: "",
        barcode: "",
      },
    ])
    expect(msg2).toContain("Structure")
    expect(msg2).toContain("serial number")
  })

  it("treats ACDB/DCDB and warehouse pipe/kit names as quantity-only (no serial)", () => {
    expect(
      validateMaterialsList([
        { name: "ACDB Box & DCDB Box", serialNumber: "", barcode: "", quantity: 1 },
        { name: "1' FLEXIBLE PIPE", serialNumber: "", barcode: "", quantity: 2 },
        { name: "Bolts Set", serialNumber: "", barcode: "", quantity: 1 },
      ])
    ).toBeNull()
  })

  it("treats warehouse cable/wire names as length in meters (no serial)", () => {
    expect(
      validateMaterialsList([
        { name: "4.0 Sqmm DC Cable BLACK", serialNumber: "", barcode: "", lengthMeters: "10" },
        { name: "16SQMM GREEN WIRE", serialNumber: "", barcode: "", lengthMeters: "25" },
      ])
    ).toBeNull()
  })

  it("detects duplicate serials across serialized lines (structure & inverter)", () => {
    const msg = validateMaterialsList([
      { name: "Mounting Structure", serialNumber: "X1", barcode: "" },
      { name: "Inverter", serialNumber: "X1", barcode: "" },
    ])
    expect(msg).toContain("duplicate serial")
  })
})

describe("validateRequiredMaterialPhotos", () => {
  it("requires photos for inverter and structure (both Mounting Structure and Structure)", () => {
    expect(validateRequiredMaterialPhotos([{ name: "Inverter" }])).toContain("Inverter")
    expect(validateRequiredMaterialPhotos([{ name: "Structure" }])).toContain("Structure")
    expect(validateRequiredMaterialPhotos([{ name: "Mounting Structure" }])).toContain("Mounting Structure")
    expect(
      validateRequiredMaterialPhotos([
        { name: "Inverter", photo: { url: "https://example.com/inv.jpg" } },
        { name: "Structure", photo: { url: "https://example.com/str.jpg" } },
      ])
    ).toBeNull()
  })

  it("requires all 4 panel photos (new file or saved URL)", () => {
    const missing = validateRequiredMaterialPhotos([
      {
        name: "Solar PV Module",
        panelPhotos: [{ url: "1" }, { url: "2" }, null, { url: "4" }],
      },
    ])
    expect(missing).toContain("panel 3")

    const ok = validateRequiredMaterialPhotos([
      {
        name: "Solar PV Module",
        panelPhotos: [{ url: "1" }, { url: "2" }, { url: "3" }, { url: "4" }],
      },
    ])
    expect(ok).toBeNull()
  })

  it("leaves photos optional for all cables, wires, pipes, ACDB/DCDB, and kit items", () => {
    expect(
      validateRequiredMaterialPhotos([
        { name: "1' FLEXIBLE PIPE" },
        { name: "ACDB BOX& DCDB BOX" },
        { name: "4.0 Sqmm DC Cable BLACK" },
        { name: "16SQMM GREEN WIRE" },
        { name: "Bolts Set" },
        { name: "EARTHING KIT" },
        { name: "CONDUIT KIT" },
      ])
    ).toBeNull()
  })
})
