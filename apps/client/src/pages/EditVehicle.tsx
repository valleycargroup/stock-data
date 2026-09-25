import { useEffect, useState } from "react";
import { useParams } from "react-router-dom";
import VehicleForm from "@/components/vehicles/vehicle-form/VehicleForm";
import { useToast } from "@/hooks/use-toast";
import { vehiclesApi, type Vehicle } from "@/lib/api";

const EditVehicle = () => {
  const { id } = useParams<{ id: string }>();
  const { toast } = useToast();
  const [vehicle, setVehicle] = useState<Vehicle | null>(null);
  const [isLoading, setIsLoading] = useState(true);

  useEffect(() => {
    if (!id) return;
    setIsLoading(true);
    vehiclesApi
      .get(id)
      .then(setVehicle)
      .catch((error) => {
        toast({
          variant: "destructive",
          title: "Failed to load vehicle",
          description: error instanceof Error ? error.message : undefined,
        });
      })
      .finally(() => setIsLoading(false));
  }, [id, toast]);

  if (isLoading) return <p className="text-muted-foreground">Loading…</p>;
  if (!vehicle) return <p className="text-muted-foreground">Vehicle not found.</p>;

  return (
    <div className="flex flex-col gap-4">
      <h1 className="text-2xl font-semibold">Edit Vehicle</h1>
      <VehicleForm mode="edit" vehicle={vehicle} />
    </div>
  );
};

export default EditVehicle;
