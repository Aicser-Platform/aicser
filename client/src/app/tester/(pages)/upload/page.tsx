'use client';

// Simple dynamic configuration that actually works

import React, { useState } from 'react';
import { FileText, Trash2, Upload } from 'lucide-react';
import { notify as message } from '@/lib/ui/notify';
import { Button } from '@/components/aicser-ui/button';
import { Card, CardContent } from '@/components/aicser-ui/card';
import { FileButton } from '@/components/aicser-ui/file-button';
import { AicserUi } from '@/components/aicser-ui/scope';

interface UploadedFile {
    name: string;
    size: number;
    type: string;
}

export default function TestUpload() {
    const [uploadedFiles, setUploadedFiles] = useState<UploadedFile[]>([]);

    const uploadOne = async (file: File) => {
        const body = new FormData();
        body.append('file', file);
        try {
            const res = await fetch('/api/upload', { method: 'POST', body });
            if (!res.ok) throw new Error('upload failed');
            message.success(`${file.name} file uploaded successfully`);
            setUploadedFiles(prev => [...prev, {
                name: file.name,
                size: file.size,
                type: file.type,
            }]);
        } catch {
            message.error(`${file.name} file upload failed.`);
        }
    };

    const handleFiles = (files: File[]) => {
        files.forEach((file) => { void uploadOne(file); });
    };

    const handleDelete = (index: number) => {
        setUploadedFiles(prev => prev.filter((_, i) => i !== index));
        message.success('File removed');
    };

    return (
        <AicserUi>
            <div className="p-6">
                <h2 className="m-0 mb-4 text-2xl font-semibold">File Upload Test</h2>
                <div className="flex w-full flex-col gap-6">
                    <Card>
                        <CardContent>
                            <h3 className="m-0 mb-3 text-sm font-medium">Upload Files</h3>
                            <div
                                className="flex flex-col items-center gap-2 rounded-lg border border-dashed p-8 text-center"
                                onDragOver={(e) => e.preventDefault()}
                                onDrop={(e) => {
                                    e.preventDefault();
                                    handleFiles(Array.from(e.dataTransfer.files));
                                }}
                            >
                                <Upload className="size-8 text-muted-foreground" />
                                <p className="m-0">Click or drag file to this area to upload</p>
                                <p className="m-0 text-sm text-muted-foreground">
                                    Support for a single or bulk upload. Strictly prohibited from uploading company data or other
                                    banned files.
                                </p>
                                <FileButton multiple onFiles={handleFiles}>
                                    <Upload />
                                    Select files
                                </FileButton>
                            </div>
                        </CardContent>
                    </Card>

                    {uploadedFiles.length > 0 && (
                        <Card>
                            <CardContent className="flex flex-col gap-3">
                                <h3 className="m-0 text-sm font-medium">Uploaded Files</h3>
                                {uploadedFiles.map((file, index) => (
                                    <Card key={index} className="py-3">
                                        <CardContent className="flex items-start justify-between gap-3">
                                            <div>
                                                <p className="m-0 flex items-center gap-2 font-medium">
                                                    <FileText className="size-4" />
                                                    {file.name}
                                                </p>
                                                <p className="m-0 mt-1 text-sm">Size: {(file.size / 1024).toFixed(2)} KB</p>
                                                <p className="m-0 text-sm">Type: {file.type}</p>
                                            </div>
                                            <Button
                                                variant="ghost"
                                                size="icon-sm"
                                                className="text-destructive"
                                                aria-label="Delete"
                                                onClick={() => handleDelete(index)}
                                            >
                                                <Trash2 />
                                            </Button>
                                        </CardContent>
                                    </Card>
                                ))}
                            </CardContent>
                        </Card>
                    )}
                </div>
            </div>
        </AicserUi>
    );
}
