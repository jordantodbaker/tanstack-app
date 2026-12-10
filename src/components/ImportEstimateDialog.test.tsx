// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

vi.mock("~/utils/estimateImport", () => ({
  MAX_IMPORT_BYTES: 1000,
  readImportWorkbook: vi.fn(),
  downloadSampleEstimate: vi
    .fn()
    .mockResolvedValue({ filename: "s.xlsx", base64: "AA==" }),
  fetchImportCatalog: vi.fn().mockResolvedValue([
    {
      id: 1,
      costCode: "150051000" + "00L",
      displayCode: "150-05-1000-00-L",
      name: "Dig",
      uom: "CY",
      status: "Active",
    },
  ]),
  importEstimate: vi.fn().mockResolvedValue({
    versionId: 9,
    versionNumber: 1,
    rowCount: 2,
    grantedCount: 1,
  }),
}));

import { ImportEstimateDialog } from "./ImportEstimateDialog";
import { downloadSampleEstimate, importEstimate } from "~/utils/estimateImport";

afterEach(cleanup);

it("previews a file, holds back until left-out money is accepted, then saves", async () => {
  const onImported = vi.fn();
  render(
    <QueryClientProvider client={new QueryClient()}>
      <ImportEstimateDialog projectId={3} onImported={onImported} />
    </QueryClientProvider>,
  );
  fireEvent.click(screen.getByRole("button", { name: "Import estimate" }));
  const csv =
    "Cost Code,Hours,Labor,Equipment\n150-05-1000-00-L,10,800,200\nGrand Total,10,800,200\n";
  fireEvent.change(screen.getByLabelText("Estimate file"), {
    target: { files: [new File([csv], "Bid 12.csv")] },
  });

  const confirm = await screen.findByRole("button", { name: "Import 2 rows" });
  expect(screen.getByLabelText("Equipment holds")).toHaveValue("equipment");
  expect(screen.getByText("Code not in the CBS")).toBeInTheDocument();
  expect(confirm).toBeDisabled();

  fireEvent.click(screen.getByLabelText(/Import without the lines/));
  expect(confirm).toBeEnabled();
  fireEvent.click(confirm);
  await waitFor(() => expect(onImported).toHaveBeenCalled());
  const { data } = vi.mocked(importEstimate).mock.calls[0][0] as {
    data: { projectId: number; name: string; lines: unknown[] };
  };
  expect(data).toMatchObject({ projectId: 3, name: "Bid 12" });
  expect(data.lines).toHaveLength(2);
});

it("downloads the sample", async () => {
  const createObjectURL = vi
    .spyOn(URL, "createObjectURL")
    .mockReturnValue("blob:x");
  render(
    <QueryClientProvider client={new QueryClient()}>
      <ImportEstimateDialog projectId={3} onImported={vi.fn()} />
    </QueryClientProvider>,
  );
  fireEvent.click(screen.getByRole("button", { name: "Import estimate" }));
  fireEvent.click(screen.getByRole("button", { name: "Download sample" }));
  await waitFor(() => expect(createObjectURL).toHaveBeenCalled());
  expect(downloadSampleEstimate).toHaveBeenCalled();
});

it("refuses a file it can't read", async () => {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <ImportEstimateDialog projectId={3} onImported={vi.fn()} />
    </QueryClientProvider>,
  );
  fireEvent.click(screen.getByRole("button", { name: "Import estimate" }));
  fireEvent.change(screen.getByLabelText("Estimate file"), {
    target: { files: [new File(["x"], "old.xls")] },
  });
  expect(await screen.findByRole("alert")).toHaveTextContent(/\.xlsx/);
});
