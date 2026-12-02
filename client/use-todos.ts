import { useRpc } from "@getpaseo/plugin/client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { deleteTodo, dispatchTodo, getTodos, saveTodo, type Todo, type TodoState } from "../shared/todo";

export const todosQueryKey = ["c4isr", "todos"] as const;

/** 代办列表: 20 s revision 轮询（指针回填在 server 的 list 里 fire-and-forget），unchanged 保留旧数据。 */
export function useTodos() {
  const rpc = useRpc(getTodos), cache = useQueryClient();
  return useQuery({
    queryKey: todosQueryKey, staleTime: 15_000, retry: 1, refetchOnWindowFocus: false, refetchInterval: 20_000,
    queryFn: async () => {
      const previous = cache.getQueryData<TodoState>(todosQueryKey);
      const next = await rpc(previous?.mode === "full" ? { revision: previous.revision } : {});
      return next.mode === "full" ? next : previous; // unchanged: the cached state stays authoritative
    },
  });
}

/** Mutations return the full state (the server answers with one) — write it straight into the cache, no refetch. */
const applyState = (cache: ReturnType<typeof useQueryClient>) => (result: { state: TodoState; error: string | null }) =>
  cache.setQueryData<TodoState>(todosQueryKey, result.state);

export function useSaveTodo() {
  const rpc = useRpc(saveTodo), cache = useQueryClient();
  return useMutation({ mutationFn: (todo: Todo) => rpc({ todo }), onSuccess: applyState(cache) });
}

export function useDeleteTodo() {
  const rpc = useRpc(deleteTodo), cache = useQueryClient();
  return useMutation({ mutationFn: (id: string) => rpc({ id }), onSuccess: applyState(cache) });
}

export function useDispatchTodo() {
  const rpc = useRpc(dispatchTodo), cache = useQueryClient();
  return useMutation({ mutationFn: (id: string) => rpc({ id }), onSuccess: applyState(cache) });
}
