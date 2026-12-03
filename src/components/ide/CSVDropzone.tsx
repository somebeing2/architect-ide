import React, { useCallback, useState } from 'react';
import { Upload, FileSpreadsheet, X } from 'lucide-react';

interface CSVDropzoneProps {
  onFileLoaded: (data: string, fileName: string) => void;
  onExcelLoaded?: (buffer: ArrayBuffer, fileName: string) => void;
  fileName?: string;
  onClear: () => void;
  /** Render a small toolbar button instead of the full drop target. */
  compact?: boolean;
}

const EXCEL_EXTS = ['.xlsx', '.xls'];

function isExcel(name: string) {
  return EXCEL_EXTS.some(ext => name.toLowerCase().endsWith(ext));
}

export function CSVDropzone({ onFileLoaded, onExcelLoaded, fileName, onClear, compact = false }: CSVDropzoneProps) {
  const [isDragging, setIsDragging] = useState(false);

  const handleFile = useCallback((file: File) => {
    if (isExcel(file.name)) {
      const reader = new FileReader();
      reader.onload = (e) => {
        const buffer = e.target?.result as ArrayBuffer;
        onExcelLoaded?.(buffer, file.name);
      };
      reader.readAsArrayBuffer(file);
    } else {
      const reader = new FileReader();
      reader.onload = (e) => {
        const text = e.target?.result as string;
        onFileLoaded(text, file.name);
      };
      reader.readAsText(file);
    }
  }, [onFileLoaded, onExcelLoaded]);

  const handleDrop = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(false);
    const file = e.dataTransfer.files[0];
    if (file && (file.name.endsWith('.csv') || isExcel(file.name))) {
      handleFile(file);
    }
  }, [handleFile]);

  const handleInputChange = useCallback((e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) handleFile(file);
    e.target.value = '';
  }, [handleFile]);

  if (fileName) {
    return (
      <div className="flex items-center gap-2 px-3 py-1.5 bg-secondary rounded text-sm">
        <FileSpreadsheet className="w-4 h-4 text-accent" />
        <span className="text-foreground font-mono text-xs" data-testid="file-name">{fileName}</span>
        <label
          title="Replace dataset"
          className="ml-1 cursor-pointer text-muted-foreground hover:text-primary transition-colors"
        >
          <Upload className="w-3.5 h-3.5" />
          <input type="file" accept=".csv,.xlsx,.xls" onChange={handleInputChange} className="hidden" aria-label="Replace dataset" />
        </label>
        <button
          onClick={onClear}
          title="Clear dataset"
          aria-label="Clear dataset"
          className="text-muted-foreground hover:text-destructive transition-colors"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>
    );
  }

  if (compact) {
    return (
      <label
        onDragOver={(e) => { e.preventDefault(); setIsDragging(true); }}
        onDragLeave={() => setIsDragging(false)}
        onDrop={handleDrop}
        className={`flex items-center gap-1.5 px-3 py-1.5 rounded text-xs font-medium cursor-pointer transition-colors ml-1 ${
          isDragging
            ? 'bg-primary/20 text-primary'
            : 'bg-secondary text-secondary-foreground hover:bg-secondary/80'
        }`}
      >
        <Upload className="w-3.5 h-3.5" />
        Upload CSV
        <input type="file" accept=".csv,.xlsx,.xls" onChange={handleInputChange} className="hidden" />
      </label>
    );
  }

  return (
    <label
      onDragOver={(e) => { e.preventDefault(); setIsDragging(true); }}
      onDragLeave={() => setIsDragging(false)}
      onDrop={handleDrop}
      className={`
        flex flex-col items-center justify-center gap-3 p-8 rounded-lg border-2 border-dashed cursor-pointer transition-all duration-200
        ${isDragging
          ? 'border-primary bg-dropzone-bg/10 animate-pulse-glow'
          : 'border-border hover:border-primary/50 hover:bg-secondary/50'
        }
      `}
    >
      <Upload className={`w-10 h-10 ${isDragging ? 'text-primary' : 'text-muted-foreground'} transition-colors`} />
      <div className="text-center">
        <p className="text-sm font-medium text-foreground">Drop file here or click to browse</p>
        <p className="text-xs text-muted-foreground mt-1">Supports .csv, .xlsx, .xls</p>
      </div>
      <input type="file" accept=".csv,.xlsx,.xls" onChange={handleInputChange} className="hidden" />
    </label>
  );
}
