import D2dForm from "@/components/d2d/D2dForm";

const D2dNew = () => {
  return (
    <div className="flex flex-col gap-6">
      <h1 className="text-2xl font-semibold">New D2D Deal</h1>
      <D2dForm mode="create" />
    </div>
  );
};

export default D2dNew;
