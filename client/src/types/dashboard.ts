// Shared Dashboard Types
// Consolidated from various components to avoid duplication

export interface DashboardWidget {
    id: string;
    type:
        | 'chart'
        | 'metric'
        | 'table'
        | 'text'
        | 'image'
        | 'filter'
        | 'kpi'
        | 'gauge'
        | 'heatmap'
        | 'funnel'
        | 'radar'
        | 'scatter'
        | 'area'
        | 'line'
        | 'bar'
        | 'pie';
    title: string;
    subtitle?: string;
    position: { x: number; y: number; w: number; h: number };
    config: any;
    options?: any; // For comprehensive defaults compatibility
    dataSource?: string;
    refreshInterval?: number;
    isVisible: boolean;
    isLocked: boolean;

    // Layout & Style Properties (Tableau-style)
    layout?: {
        // Positioning
        x: number;
        y: number;
        width: number;
        height: number;
        minWidth?: number;
        minHeight?: number;
        maxWidth?: number;
        maxHeight?: number;

        // Responsive behavior
        responsive: boolean;
        breakpoints?: {
            xs?: { w: number; h: number };
            sm?: { w: number; h: number };
            md?: { w: number; h: number };
            lg?: { w: number; h: number };
            xl?: { w: number; h: number };
        };

        // Grid behavior
        static?: boolean;
        isDraggable?: boolean;
        isResizable?: boolean;
        isBounded?: boolean;

        // Container properties
        containerPadding?: [number, number];
        margin?: [number, number];
    };

    style?: {
        // Background & Borders
        backgroundColor?: string;
        borderColor?: string;
        borderWidth?: number;
        borderStyle?: 'solid' | 'dashed' | 'dotted' | 'none';
        borderRadius?: number;

        // Spacing & Padding
        padding?: number | [number, number] | [number, number, number, number];
        margin?: number | [number, number] | [number, number, number, number];

        // Typography
        fontSize?: number;
        fontWeight?: 'normal' | 'bold' | 'lighter' | 'bolder' | number;
        fontFamily?: string;
        textAlign?: 'left' | 'center' | 'right';
        color?: string;
        lineHeight?: number;

        // Effects & Animation
        shadow?: string;
        opacity?: number;
        zIndex?: number;
        transform?: string;
        transition?: string;
        animation?: string;
    };

    // Interaction & Behavior
    behavior?: {
        clickable?: boolean;
        hoverable?: boolean;
        selectable?: boolean;
        draggable?: boolean;
        resizable?: boolean;
        onHover?: 'highlight' | 'tooltip' | 'none';
        onClick?: 'select' | 'drill' | 'navigate' | 'none';
    };

    // Data & Refresh
    data?: {
        source?: string;
        query?: string;
        refreshInterval?: number;
        autoRefresh?: boolean;
        cache?: boolean;
        cacheTimeout?: number;
        // If widget is bound to a saved query snapshot
        snapshotId?: string | number;
    };

    // Widget-specific properties
    chart?: {
        type:
            | 'bar'
            | 'line'
            | 'pie'
            | 'area'
            | 'scatter'
            | 'radar'
            | 'heatmap'
            | 'funnel'
            | 'gauge';
        options?: any;
        colors?: string[];
        animation?: boolean;
        legend?: boolean;
        tooltip?: boolean;
        grid?: boolean;
    };

    filter?: {
        type: 'dropdown' | 'dateRange' | 'date' | 'slider' | 'search' | 'checkbox';
        field: string;
        options?: any[];
        defaultValue?: any;
        isGlobal?: boolean;
        affects?: string[];
        numericMin?: number;
        numericMax?: number;
    };

    // Enhanced properties
    tags?: string[];
    description?: string;
    author?: string;
    createdAt?: Date;
    updatedAt?: Date;
    version?: string;
    isTemplate?: boolean;
    isPublic?: boolean;
    likes?: number;
    downloads?: number;
}

export interface DashboardFilter {
    id: string;
    name: string;
    type: 'dropdown' | 'dateRange' | 'date' | 'slider' | 'search' | 'checkbox';
    field: string;
    options?: any[];
    defaultValue?: any;
    isGlobal?: boolean;
    affects?: string[];
    /** Data source used to load dynamic filter options. */
    dataSourceId?: string;
    /** Table name context for loading filter options. */
    tableName?: string;
    /** Slider / numeric range bounds (global filter bar). */
    numericMin?: number;
    numericMax?: number;
    /** Control width in the report filter strip (builder-configurable). */
    displayWidth?: 'sm' | 'md' | 'lg';
}

/** A typed value every widget's SQL can use: `{{id}}` puts the picked values in, `{{id: column}}` a condition, and
 * `[[ … ]]` drops a part while the value is empty. Values are checked on the server before they reach SQL. */
export interface DashboardParameter {
    id: string;
    label?: string;
    type: 'text' | 'number' | 'date';
    multi?: boolean;
    /** Fixed choices; the only values a viewer without an account can pick. */
    options?: Array<string | number>;
    /** Choices read from data (saved with the dashboard; never sent to viewers). */
    options_sql?: { data_source_id: string; sql: string };
    /** Set by the server in place of options_sql. */
    options_from_data?: boolean;
    min?: number;
    max?: number;
    default?: Array<string | number> | string | number | null;
}

export type ParameterValues = Record<string, Array<string | number>>;

/** What a saved view keeps: parameter values, runtime filters and a page. */
export interface DashboardViewState {
    parameters?: ParameterValues;
    filters?: Array<{ field: string; operator: string; value: unknown; type?: string }>;
    page_id?: string;
}

export interface DashboardSavedView {
    id: string;
    dashboard_id: string;
    name: string;
    state: DashboardViewState;
    shared: boolean;
    /** The view this person opens the dashboard with. */
    is_default: boolean;
    /** Saved by this person (only they can change or delete it). */
    mine: boolean;
    created_at?: string | null;
    updated_at?: string | null;
}

/** How fresh a dashboard's data is, from its sources' own refresh schedules. `sources` only for signed-in viewers. */
export interface DashboardFreshness {
    scheduled: boolean;
    last_refreshed_at: string | null;
    stale: boolean;
    sources?: Array<{
        data_source_id: string;
        name: string;
        last_success_at: string | null;
        next_run_at: string | null;
        status: 'idle' | 'running' | 'ok' | 'failed' | string;
        stale: boolean;
        scheduled: boolean;
        window?: { start: string; end: string } | null;
    }>;
}

export interface DashboardTheme {
    id: string;
    name: string;
    colors: {
        primary: string;
        secondary: string;
        background: string;
        surface: string;
        text: string;
        textSecondary: string;
    };
    typography: {
        fontFamily: string;
        fontSize: number;
        fontWeight: string;
    };
    spacing: {
        padding: number;
        margin: number;
        borderRadius: number;
    };
    isDark: boolean;
}

export interface DashboardLayout {
    id: string;
    name: string;
    columns: number;
    rows: number;
    breakpoints: {
        xs: number;
        sm: number;
        md: number;
        lg: number;
        xl: number;
    };
    containerPadding: [number, number];
    margin: [number, number];
}

export interface DashboardConfig {
    id: string;
    name: string;
    description?: string;
    widgets: DashboardWidget[];
    filters: DashboardFilter[];
    theme: DashboardTheme;
    layout: DashboardLayout;
    settings: {
        autoSave: boolean;
        autoRefresh: boolean;
        refreshInterval: number;
        allowEdit: boolean;
        allowShare: boolean;
        allowExport: boolean;
    };
    metadata: {
        createdBy: string;
        createdAt: Date;
        updatedAt: Date;
        version: string;
        tags: string[];
    };
}

// Simplified widget interface for Zustand store
export interface Widget {
    id: string;
    type: string;
    title: string;
    config: any;
    data?: any;
    position: { x: number; y: number; w: number; h: number };
}

// Enhanced widget interface for UnifiedDesignPanel
export interface EnhancedDashboardWidget {
    id: string;
    type: string;
    title: string;
    name: string;
    icon: React.ReactNode;
    category: string;
    tooltip: string;
    position: { x: number; y: number };
    size: { width: number; height: number };
    config?: any;
    data?: any;
    content?: string;
    style: {
        backgroundColor: string;
        borderColor: string;
        borderRadius: number;
        padding: number;
        shadow: string;
        opacity: number;
        zIndex: number;
        fontSize?: number;
        fontWeight?: string;
        textAlign?: 'left' | 'center' | 'right';
        color?: string;
    };
    isVisible: boolean;
    isSelected: boolean;
    isLocked: boolean;
    isResizable: boolean;
    isDraggable: boolean;
    refreshInterval?: number;
    lastRefresh?: Date;
    dataSource?: string;
    query?: string;
    filters?: string[];
    parameters?: string[];
    tags?: string[];
    description?: string;
    author?: string;
    createdAt?: Date;
    updatedAt?: Date;
    version?: string;
    isTemplate?: boolean;
    isPublic?: boolean;
    likes?: number;
    downloads?: number;
}
