import { useRef, useState } from "react";
import { Upload } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useToast } from "@/hooks/use-toast";
import { useAuth } from "@/contexts/AuthContext";
import { can } from "@/lib/api";

interface CsvUploadButtonProps<T> {
  label: string;
  onUpload: (file: File) => Promise<T>;
  describeResult: (result: T) => string;
  onSuccess?: () => void;
  // the sheet's "Upload …" permission (Settings > Access): without it the button is not shown (the server refuses too)
  permission: string;
}

// Shared upload-a-CSV-and-toast-the-result button, used by the titles and
// D2D real ingestion endpoints (VB-832) - same shape as the Vehicles page's
// own "Import STOCK_DATA CSV" button, factored out once a second and third
// use case showed up instead of copy-pasting the file-input/toast wiring
// again.
function CsvUploadButton<T>({ label, onUpload, describeResult, onSuccess, permission }: CsvUploadButtonProps<T>) {
  const { toast } = useToast();
  const { user } = useAuth();
  const [isUploading, setIsUploading] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  if (!can(user, permission)) return null;

  async function handleFileSelected(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;

    setIsUploading(true);
    try {
      const result = await onUpload(file);
      toast({ title: "Import complete", description: describeResult(result) });
      onSuccess?.();
    } catch (error) {
      toast({
        variant: "destructive",
        title: "Import failed",
        description: error instanceof Error ? error.message : undefined,
      });
    } finally {
      setIsUploading(false);
    }
  }

  return (
    <>
      <input ref={fileInputRef} type="file" accept=".csv" className="hidden" onChange={handleFileSelected} />
      <Button variant="outline" size="sm" onClick={() => fileInputRef.current?.click()} disabled={isUploading}>
        <Upload className="h-4 w-4" />
        {isUploading ? "Importing…" : label}
      </Button>
    </>
  );
}

export default CsvUploadButton;
