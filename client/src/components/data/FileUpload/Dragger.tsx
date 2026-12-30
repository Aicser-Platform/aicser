'use client';

import React, { useRef, useState } from 'react';
import { Inbox } from 'lucide-react';
import { notify as message } from '@/lib/ui/notify';
import { AicserUi } from '@/components/aicser-ui/scope';
import { Spinner } from '@/components/aicser-ui/spinner';
import { IFileUpload } from './types';
import { UiText, useUiText } from '@/lib/i18n/uiText';

export interface UploadDraggerProps {
    onUpload: (fileData?: IFileUpload) => void;
    validFileTypes?: string[];
    projectId?: string | number; // Project ID for file ownership
}

const MAX_FILE_SIZE = 50 * 1024 * 1024; // 50MB - Enhanced limit
const UPLOAD_API_URL = '/api/data/upload'; // Use same-origin proxy for uploads

type UploadDataSource = {
    id?: string;
    name?: string;
    content_type?: string;
    format?: string;
    storage_type?: string;
    size?: number;
    uuid_filename?: string;
    row_count?: number | null;
    schema?: Record<string, unknown>;
    preview?: unknown;
    uploaded_at?: string | null;
};

type UploadApiResponse = {
    success?: boolean;
    message?: string;
    error?: string;
    data_source?: UploadDataSource;
};

const UploadDragger: React.FC<UploadDraggerProps> = ({
    onUpload,
    validFileTypes = ['csv', 'xlsx', 'xls', 'json', 'tsv'], // Enhanced file support
    projectId,
}) => {
  const uiText = useUiText();
    const inputRef = useRef<HTMLInputElement>(null);
    const [uploading, setUploading] = useState(false);
    const [dragOver, setDragOver] = useState(false);

    const handleFileSizeValidation = (file: File): boolean => {
        if (file.size > MAX_FILE_SIZE) {
            message.error(uiText("File must be smaller than 50MB!"));
            return false;
        }
        return true;
    };

    const handleFileTypeValidation = (file: File): boolean => {
        if (validFileTypes.length === 0) return true;

        const fileExtension = file.name.toLowerCase().split('.').pop();
        const isValidExtension = validFileTypes.includes(fileExtension || '');

        if (!isValidExtension) {
            message.error(
                `You can only upload ${validFileTypes.join(' or ')} files!`
            );
            return false;
        }
        return true;
    };

    const validateFile = (file: File): boolean => {
        return handleFileSizeValidation(file) && handleFileTypeValidation(file);
    };

    const uploadFile = async (file: File): Promise<void> => {
        if (!validateFile(file)) return;
        const body = new FormData();
        body.append('file', file);
        if (projectId) body.append('project_id', projectId.toString());
        setUploading(true);
        try {
            const res = await fetch(UPLOAD_API_URL, { method: 'POST', body });
            const response = (await res.json().catch(() => undefined)) as UploadApiResponse | undefined;
            if (!res.ok) {
                message.error(`${file.name} file upload failed.`);
                return;
            }
            if (response && response.success) {
                const dataSource = response.data_source;
                const uploadResponse = new IFileUpload(
                    dataSource?.name || file.name,
                    dataSource?.content_type || `application/${dataSource?.format || 'unknown'}`,
                    dataSource?.storage_type || 'local',
                    dataSource?.size ?? file.size ?? 0,
                    dataSource?.uuid_filename || dataSource?.id || Date.now().toString()
                );
                uploadResponse.rowCount = dataSource?.row_count;
                uploadResponse.schema = dataSource?.schema;
                uploadResponse.preview = dataSource?.preview;
                uploadResponse.uploadedAt = dataSource?.uploaded_at;
                onUpload(uploadResponse);
                message.success(
                    `${file.name} file uploaded successfully. ${response.message || ''}`
                );
            } else {
                message.error(`Upload failed: ${response?.error || 'Unknown error'}`);
            }
        } catch {
            message.error(`${file.name} file upload failed.`);
        } finally {
            setUploading(false);
        }
    };

    const acceptFiles = (files: FileList | null) => {
        if (!files || files.length === 0) return;
        // One source per file, one after the other (the list is emptied once this returns).
        void Array.from(files).reduce((before, file) => before.then(() => uploadFile(file)), Promise.resolve());
    };

    return (
        <AicserUi>
            <button
                type="button"
                disabled={uploading}
                onClick={() => inputRef.current?.click()}
                onDragOver={(event) => {
                    event.preventDefault();
                    setDragOver(true);
                }}
                onDragLeave={() => setDragOver(false)}
                onDrop={(event) => {
                    event.preventDefault();
                    setDragOver(false);
                    acceptFiles(event.dataTransfer.files);
                }}
                className={`flex w-full flex-col items-center gap-2 rounded-xl border border-dashed px-4 py-8 text-center ${dragOver ? 'border-primary bg-primary/5' : 'border-input bg-muted/30'}`}
            >
                {uploading ? <Spinner className="size-8" /> : <Inbox className="size-8 text-muted-foreground" aria-hidden />}
                <p className="m-0 text-sm font-medium"><UiText s="Click or drag file to this area to upload" /></p>
                <p className="m-0 text-sm text-muted-foreground">
                    {validFileTypes.length > 0
                        ? `Support for ${validFileTypes.join(', ')} files only.`
                        : 'Upload any file type'}
                </p>
            </button>
            <input
                ref={inputRef}
                type="file"
                hidden
                multiple
                accept={validFileTypes.map((type) => `.${type}`).join(',')}
                onChange={(event) => {
                    acceptFiles(event.target.files);
                    event.target.value = '';
                }}
            />
        </AicserUi>
    );
};

export default UploadDragger;
