import VehicleForm from "@/components/vehicles/vehicle-form/VehicleForm";

const AddVehicle = () => {
  return (
    <div className="flex flex-col gap-4">
      <h1 className="text-2xl font-semibold">Add Vehicle</h1>
      <VehicleForm mode="create" />
    </div>
  );
};

export default AddVehicle;
