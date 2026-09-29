import { useEffect, useState } from "react";
import { useParams } from "react-router-dom";
import { Skeleton } from "@/components/ui/skeleton";
import { useToast } from "@/hooks/use-toast";
import { d2dApi, type D2dDeal } from "@/lib/api";
import D2dForm from "@/components/d2d/D2dForm";

const D2dDetail = () => {
  const { id } = useParams<{ id: string }>();
  const { toast } = useToast();
  const [deal, setDeal] = useState<D2dDeal | null>(null);
  const [isLoading, setIsLoading] = useState(true);

  useEffect(() => {
    if (!id) return;
    setIsLoading(true);
    d2dApi
      .get(id)
      .then(setDeal)
      .catch((error) => {
        toast({
          variant: "destructive",
          title: "Failed to load deal",
          description: error instanceof Error ? error.message : undefined,
        });
      })
      .finally(() => setIsLoading(false));
  }, [id, toast]);

  if (isLoading) {
    return (
      <div className="flex flex-col gap-4">
        <Skeleton className="h-8 w-64" />
        <Skeleton className="h-64 w-full max-w-2xl" />
      </div>
    );
  }

  if (!deal) {
    return <p className="text-muted-foreground">Deal not found.</p>;
  }

  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="text-2xl font-semibold">{deal.vin}</h1>
        <p className="text-sm text-muted-foreground">Stock #{deal.stock_number ?? "—"}</p>
      </div>
      <D2dForm mode="edit" deal={deal} />
    </div>
  );
};

export default D2dDetail;
