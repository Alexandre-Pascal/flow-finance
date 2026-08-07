import { readFileSync } from "fs";
import { describe, expect, it } from "vitest";
import { parsePeaImportFile } from "@/lib/pea/import";

const SAMPLE_FR = `Date;Type;ISIN;Nom;Quantité;Montant;ID
2026-07-01;Achat;LU1681043599;Amundi MSCI World;0.28;200,00;ord-1
2026-07-01;Versement;;;0;200,00;dep-1
2026-08-01;Achat;LU1681043599;Amundi MSCI World;0.27;200,00;ord-2
`;

const SAMPLE_TR_OFFICIAL = `"datetime","date","account_type","category","type","asset_class","name","symbol","shares","price","amount","fee","tax","currency","original_amount","original_currency","fx_rate","description","transaction_id","counterparty_name","counterparty_iban","payment_reference","mcc_code"
"2026-08-03T07:02:21.675399Z","2026-08-03","DEFAULT","CASH","TRANSFER_INBOUND","","M.       MARTIN ARTHUR","","","","200.000000","","","EUR","","","","Incoming transfer from M.       MARTIN ARTHUR","95ed1e61-c595-4446-a209-e63730ee55e2","M.       MARTIN ARTHUR","FR7630006000011234567890189","",""
"2026-08-03T08:41:50.240Z","2026-08-03","PEA","TRADING","BUY","FUND","MSCI World Swap PEA EUR (Acc)","IE0002XZSHO1","29.0000000000","6.8720000000","-199.29","","","EUR","","","","Savings plan execution IE0002XZSHO1 iShares VI plc - iShares MSCI World Swap PEA UCITS ETF EUR (Acc), quantity: 29","9dd62f91-96c3-47b0-8ecc-07d8cc421d0b","","","",""
"2026-08-03T09:01:18.108709Z","2026-08-03","DEFAULT","CASH","TRANSFER_OUT","","","","","","-198.290000","","","EUR","","","","Versement PEA","5f61b99d-635a-4427-ab85-13bac1d5514d","","","",""
"2026-08-03T09:01:18.138239Z","2026-08-03","PEA","CASH","TRANSFER_IN","","","","","","198.290000","","","EUR","","","","Versement PEA","8f452014-415a-4fce-b028-e60ab02d958a","","","",""
`;

describe("parsePeaImportFile", () => {
  it("parse un export Trade Republic FR et reconstruit les positions", () => {
    const result = parsePeaImportFile(SAMPLE_FR);
    expect(result.rows).toHaveLength(3);
    expect(result.periodStart).toBe("2026-07-01");
    expect(result.periodEnd).toBe("2026-08-01");
    expect(result.positions).toHaveLength(1);
    expect(result.positions[0]).toMatchObject({
      isin: "LU1681043599",
      quantity: 0.55,
      costBasisEur: 400,
    });
  });

  it("parse l'export officiel TR : filtre PEA, ISIN via symbol, parts entières", () => {
    const result = parsePeaImportFile(SAMPLE_TR_OFFICIAL);

    expect(result.rows).toHaveLength(2);
    expect(result.rows).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          kind: "buy",
          isin: "IE0002XZSHO1",
          name: "MSCI World Swap PEA EUR (Acc)",
          quantity: 29,
          amountEur: 199.29,
          externalRef: "tr:9dd62f91-96c3-47b0-8ecc-07d8cc421d0b",
        }),
        expect.objectContaining({
          kind: "deposit",
          isin: null,
          amountEur: 198.29,
          externalRef: "tr:8f452014-415a-4fce-b028-e60ab02d958a",
        }),
      ]),
    );

    expect(result.positions).toEqual([
      {
        isin: "IE0002XZSHO1",
        name: "MSCI World Swap PEA EUR (Acc)",
        quantity: 29,
        costBasisEur: 199.29,
      },
    ]);
  });

  it("parse le fichier d'export réel téléchargé", () => {
    const content = readFileSync(
      "/Users/arthur/Downloads/Exportation de transactions 3.csv",
      "utf8",
    );
    const result = parsePeaImportFile(content);
    expect(result.positions[0]).toMatchObject({
      isin: "IE0002XZSHO1",
      quantity: 29,
      costBasisEur: 199.29,
    });
  });
});
