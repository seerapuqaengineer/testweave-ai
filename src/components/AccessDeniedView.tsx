import { ArrowRight, FolderPlus, ShieldAlert } from 'lucide-react';
import { Link } from 'react-router-dom';

export function AccessDeniedView({ fallbackPath }: { fallbackPath: string }) {
  return (
    <div className="flex flex-1 items-center justify-center bg-slate-50 px-4 py-16">
      <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-8 text-center">
        <ShieldAlert className="mx-auto h-9 w-9 text-red-600" />
        <h1 className="mt-4 font-display text-xl font-bold text-slate-900">
          Access Denied
        </h1>
        <p className="mt-2 text-xs leading-relaxed text-slate-600">
          You do not have permission to view this project, or the project does not exist in your
          workspace. Ask a project Admin to invite you if you need access.
        </p>
        <Link
          to={fallbackPath}
          className="mt-5 inline-flex items-center gap-1.5 rounded-lg bg-blue-700 px-4 py-2 text-xs font-medium text-white hover:bg-blue-800 whitespace-nowrap"
        >
          <span>Return to My Dashboard</span>
          <ArrowRight className="h-3.5 w-3.5" />
        </Link>
      </div>
    </div>
  );
}

export function EmptyWorkspaceView({
  onOpenCreateProject,
}: {
  onOpenCreateProject: () => void;
}) {
  return (
    <div className="flex flex-1 items-center justify-center bg-slate-50 px-4 py-16">
      <div className="w-full max-w-lg rounded-xl border border-slate-200 bg-white p-8 text-center">
        <FolderPlus className="mx-auto h-10 w-10 text-blue-700" />
        <h1 className="mt-4 font-display text-2xl font-bold tracking-tight text-slate-900">
          Workspace Dashboard
        </h1>
        <p className="mt-2 text-sm leading-relaxed text-slate-600">
          Your TestWeave AI workspace is ready. Create your first QA project to start mapping your
          application, generating test cases, planning sprints, and running automated checks.
        </p>
        <button
          type="button"
          onClick={onOpenCreateProject}
          className="mt-6 inline-flex items-center gap-2 rounded-lg bg-blue-700 px-5 py-2.5 text-sm font-medium text-white transition-colors hover:bg-blue-800 whitespace-nowrap"
        >
          <span>+ Create Your First Project</span>
          <ArrowRight className="h-4 w-4" />
        </button>
      </div>
    </div>
  );
}
