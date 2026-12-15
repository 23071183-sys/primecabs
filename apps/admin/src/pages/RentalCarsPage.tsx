import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CarFront } from "lucide-react";
import { useState } from "react";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Card, EmptyState, ErrorState, PageHeader, Skeleton, Table, Td, Th } from "@/components/ui/Data";
import { ConfirmDialog } from "@/components/ui/Overlay";
import { useToast } from "@/components/ui/Toast";
import { api, errorMessage } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { fmtPhone, inrFromPaise } from "@/lib/format";
import type { RentalListing } from "@/lib/types";

/** Drivers' cars listed for rental (with the driver). Customers book them directly; PrimeCabs can pause a listing. */
export function RentalCarsPage() {
  const { can } = useAuth();
  const qc = useQueryClient();
  const toast = useToast();
  const list = useQuery({ queryKey: ["rental-listings"], queryFn: () => api<RentalListing[]>("/admin/rental-listings") });
  const [pausing, setPausing] = useState<RentalListing | null>(null);
  const resume = useMutation({
    mutationFn: (id: string) => api(`/admin/rental-listings/${id}/resume`, { method: "POST" }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["rental-listings"] });
      toast("Listing is back on the customer app");
    },
    onError: (e) => toast(errorMessage(e), "error"),
  });

  const status = (l: RentalListing) =>
    l.pausedByAdmin ? <Badge tone="red">Paused by PrimeCabs</Badge> : l.live ? <Badge tone="green">Open for bookings</Badge> : <Badge tone="gray">Paused by driver</Badge>;

  return (
    <>
      <PageHeader
        title="Rental cars"
        description="Drivers list their car, with themselves driving, at their own price per day. Customers book a listed car directly from the Rental tab; bookings appear under Car requests."
      />
      <Card padded={false}>
        {list.isError ? (
          <ErrorState message={errorMessage(list.error)} onRetry={() => list.refetch()} />
        ) : !list.data ? (
          <div className="space-y-2 p-5">
            <Skeleton className="h-10" />
            <Skeleton className="h-10" />
          </div>
        ) : list.data.length === 0 ? (
          <EmptyState icon={<CarFront className="size-5" />} title="No cars listed yet" body="Drivers list their cars from Host rental service in the driver app." />
        ) : (
          <Table>
            <thead>
              <tr>
                <Th>Car</Th>
                <Th>Driver</Th>
                <Th>City</Th>
                <Th className="text-right">Per day</Th>
                <Th className="text-right">Km a day</Th>
                <Th className="text-right">Extra km</Th>
                <Th className="text-right">Bookings</Th>
                <Th>Status</Th>
                <Th />
              </tr>
            </thead>
            <tbody>
              {list.data.map((l) => (
                <tr key={l.id}>
                  <Td>
                    <div className="font-medium text-ink">{l.vehicle.name}</div>
                    <div className="text-xs text-ink-2">
                      {l.vehicleType.name} · {l.vehicle.registrationNo}
                    </div>
                  </Td>
                  <Td>
                    <div className="text-ink">{l.driver.name}</div>
                    <div className="text-xs tabular text-ink-2">{fmtPhone(l.driver.phone)}</div>
                  </Td>
                  <Td className="text-ink-2">{l.city.name}</Td>
                  <Td className="text-right font-medium tabular text-ink">{inrFromPaise(l.ratePerDay)}</Td>
                  <Td className="text-right tabular text-ink-2">{l.kmPerDay} km</Td>
                  <Td className="text-right tabular text-ink-2">{inrFromPaise(l.extraKmRate)}/km</Td>
                  <Td className="text-right tabular text-ink-2">{l.bookings}</Td>
                  <Td>
                    {status(l)}
                    {l.pausedByAdmin && l.pauseReason && <div className="mt-1 max-w-48 text-xs text-ink-2">{l.pauseReason}</div>}
                  </Td>
                  <Td className="text-right">
                    {can("rides.review") &&
                      (l.pausedByAdmin ? (
                        <Button size="sm" loading={resume.isPending && resume.variables === l.id} onClick={() => resume.mutate(l.id)}>
                          Resume
                        </Button>
                      ) : (
                        <Button size="sm" variant="danger" onClick={() => setPausing(l)}>
                          Pause
                        </Button>
                      ))}
                  </Td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
      </Card>
      <ConfirmDialog
        open={!!pausing}
        onClose={() => setPausing(null)}
        title={pausing ? `Pause ${pausing.vehicle.name}?` : ""}
        body="Customers won't see this car until you resume it. Bookings already made stay as they are."
        confirmLabel="Pause listing"
        tone="danger"
        reasonLabel="Reason shown to the driver"
        reasonPlaceholder="For example: the price is far above other cars"
        onConfirm={async (reason) => {
          await api(`/admin/rental-listings/${pausing!.id}/pause`, { method: "POST", body: { reason } });
          await qc.invalidateQueries({ queryKey: ["rental-listings"] });
          toast("Listing paused");
        }}
      />
    </>
  );
}
