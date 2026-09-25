import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { ChevronLeft, ChevronRight } from "lucide-react";

interface TablePaginationProps {
  currentPage: number;
  totalPages: number;
  itemsPerPage: number;
  totalItems: number;
  startIndex: number;
  endIndex: number;
  onPageChange: (page: number) => void;
  onItemsPerPageChange: (items: number) => void;
  itemsPerPageOptions?: number[];
}

const TablePagination = ({
  currentPage,
  totalPages,
  itemsPerPage,
  totalItems,
  startIndex,
  endIndex,
  onPageChange,
  onItemsPerPageChange,
  itemsPerPageOptions,
}: TablePaginationProps) => {
  const normalizedPageSizeOptions = Array.from(
    new Set([...(itemsPerPageOptions ?? [25, 50, 100]), itemsPerPage]),
  )
    .filter((value) => Number.isFinite(value) && value > 0)
    .sort((a, b) => a - b);
  const safeTotalPages = Math.max(totalPages, 1);
  const displayStart = totalItems === 0 ? 0 : startIndex + 1;
  const displayEnd = totalItems === 0 ? 0 : Math.min(endIndex, totalItems);
  const visiblePageCount = Math.min(5, safeTotalPages);
  const halfWindow = Math.floor(visiblePageCount / 2);
  let startPage = Math.max(1, currentPage - halfWindow);
  let endPage = startPage + visiblePageCount - 1;

  if (endPage > safeTotalPages) {
    endPage = safeTotalPages;
    startPage = Math.max(1, endPage - visiblePageCount + 1);
  }

  const pageNumbers = Array.from(
    { length: visiblePageCount },
    (_, index) => startPage + index,
  );

  return (
    <div className="flex w-full max-w-full min-w-0 flex-wrap items-center justify-between gap-4 overflow-x-hidden bg-muted/30 p-4">
      <div className="flex min-w-0 flex-wrap items-center gap-4">
        <div className="text-sm text-muted-foreground">
          Showing {displayStart}-{displayEnd} of {totalItems}
        </div>
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <span className="text-sm text-muted-foreground">Rows per page:</span>
          <Select
            value={itemsPerPage.toString()}
            onValueChange={(value) => onItemsPerPageChange(Number(value))}
          >
            <SelectTrigger className="w-24 h-9">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {normalizedPageSizeOptions.map((option) => (
                <SelectItem key={option} value={String(option)}>
                  {option}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </div>
      <div className="flex max-w-full flex-wrap items-center gap-2">
        <Button
          variant="outline"
          size="icon"
          className="h-9 w-9"
          onClick={() => onPageChange(Math.max(1, currentPage - 1))}
          disabled={currentPage <= 1}
        >
          <ChevronLeft className="h-4 w-4" />
        </Button>
        <div className="flex max-w-full flex-wrap items-center gap-1">
          {pageNumbers.map((pageNumber) => (
            <Button
              key={pageNumber}
              variant={currentPage === pageNumber ? "default" : "outline"}
              size="sm"
              className="h-9 min-w-9"
              onClick={() => onPageChange(pageNumber)}
            >
              {pageNumber}
            </Button>
          ))}
        </div>
        <Button
          variant="outline"
          size="icon"
          className="h-9 w-9"
          onClick={() => onPageChange(Math.min(safeTotalPages, currentPage + 1))}
          disabled={currentPage >= safeTotalPages}
        >
          <ChevronRight className="h-4 w-4" />
        </Button>
      </div>
    </div>
  );
};

export default TablePagination;
