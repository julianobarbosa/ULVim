-- OpenCode is ULVim's default assistant. The commit-buffer action sends only a
-- draft request; the user reviews and saves the message.
local M = {}
local MAX_STAGED_DIFF_BYTES = 64 * 1024
local DENY_ALL = { { action = "*", resource = "*", effect = "deny" } }

local function builtin(name)
	return function(context) return require("opencode.context.builtins")[name](context) end
end

local function worktree_from_gitdir(name)
	local marker_start, marker_end = name:find("/%.git/worktrees/", 1)
	local gitdir
	if marker_start then
		local worktree = name:sub(marker_end + 1):match("^([^/]+)/")
		if worktree then gitdir = name:sub(1, marker_start - 1) .. "/.git/worktrees/" .. worktree end
	else
		marker_start, marker_end = name:find("/%.git/modules/", 1)
		if marker_start then
			local module_path = name:sub(marker_end + 1):match("^(.*)/[^/]+$")
			if module_path then
				gitdir = name:sub(1, marker_start - 1) .. "/.git/modules/" .. module_path
				local root = vim.fs.joinpath(name:sub(1, marker_start - 1), module_path)
				local gitfile = vim.fn.filereadable(root .. "/.git") == 1 and vim.fn.readfile(root .. "/.git") or {}
				local target = gitfile[1] and gitfile[1]:match("^gitdir:%s*(.+)%s*$")
				if target then
					if vim.fn.isabsolutepath(target) == 0 then target = vim.fs.joinpath(root, target) end
					if vim.fs.normalize(target) == vim.fs.normalize(gitdir) then return root end
				end
				return nil
			end
		end
	end
	if not gitdir then return nil end

	if vim.fn.filereadable(gitdir .. "/gitdir") ~= 1 then return nil end
	local metadata = vim.fn.readfile(gitdir .. "/gitdir")
	for _, line in ipairs(metadata) do
		local gitfile = line:match("^gitdir:%s*(.+)%s*$") or line:match("^%s*(.-)%s*$")
		if gitfile and gitfile ~= "" then
			if vim.fn.isabsolutepath(gitfile) == 0 then gitfile = vim.fs.joinpath(gitdir, gitfile) end
			gitfile = vim.fs.normalize(gitfile)
			if vim.fs.basename(gitfile) == ".git" then return vim.fs.dirname(gitfile) end
		end
	end
end

local function repository_root(buf)
	local name = vim.api.nvim_buf_get_name(buf)
	if name == "" then return nil end
	local metadata_root = worktree_from_gitdir(name)
	if metadata_root then return metadata_root end

	-- A linked-worktree gitdir must not fall through to its common repository.
	local linked_gitdir = name:find("/%.git/worktrees/", 1) or name:find("/%.git/modules/", 1)
	if not linked_gitdir then
		local path_root = vim.fs.root(name, ".git")
		if path_root and path_root ~= "" then return path_root end
	end

	-- Fugitive understands virtual commit buffers and can recover a worktree
	-- when its gitdir metadata is available only through Fugitive.
	if vim.fn.exists("*FugitiveWorkTree") == 1 then
		local ok, root = pcall(vim.fn.FugitiveWorkTree, buf)
		if ok and type(root) == "string" and root ~= "" then return root end
	end
end

function M.staged_diff(context)
	local buf = context and context.buf
	if not buf then return nil, "No commit buffer is available." end
	local root = repository_root(buf)
	if not root or root == "" then return nil, "Could not resolve this commit buffer's Git worktree." end
	local env = vim.fn.environ()
	for key in pairs(env) do
		if key:match("^GIT_") then env[key] = nil end
	end
	local chunks, bytes, oversized = {}, 0, false
	local process
	local ok, spawned = pcall(vim.system, { "git", "diff", "--cached", "--no-ext-diff", "--no-textconv", "--no-color", "--" }, {
		cwd = root,
		env = env,
		clear_env = true,
		stdout = function(_, data)
			if not data then return end
			bytes = bytes + #data
			if bytes > MAX_STAGED_DIFF_BYTES then
				oversized = true
				if process then process:kill("sigterm") end
			else
				chunks[#chunks + 1] = data
			end
		end,
		stderr = false,
		timeout = 5000,
	})
	if not ok then return nil, "Could not start Git to read the staged changes." end
	process = spawned
	if oversized then process:kill("sigterm") end
	local waited, result = pcall(function() return process:wait() end)
	if not waited then return nil, "Git could not read the staged changes for this worktree." end
	if oversized then
		return nil, ("The staged diff exceeds the %d-byte draft limit."):format(MAX_STAGED_DIFF_BYTES)
	end
	if result.code ~= 0 then return nil, "Git could not read the staged changes for this worktree." end
	local diff = table.concat(chunks)
	if diff == "" then return nil, "There are no staged changes to draft from." end
	return diff
end

local function session_from(response, root)
	if type(response) ~= "table" then return nil end
	local session = response.data or response
	if type(session) ~= "table" or type(session.id) ~= "string" then return nil end
	if type(session.location) ~= "table" or session.location.directory ~= root then return nil end
	if type(session.permissions) ~= "table" or #session.permissions ~= 1 then return nil end
	local rule = session.permissions[1]
	if type(rule) ~= "table" or rule.action ~= "*" or rule.resource ~= "*" or rule.effect ~= "deny" then
		return nil
	end
	return session
end

function M.send_restricted_draft(server, root, prompt)
	local Promise = require("opencode.promise")
	return server:request("/api/session", "POST", {
		title = "ULVim commit draft",
		location = { directory = root },
		permissions = DENY_ALL,
	}):next(function(response)
		local session = session_from(response, root)
		if session then return Promise.resolve(session) end
		local candidate = type(response) == "table" and (response.data or response) or nil
		local id = type(candidate) == "table" and candidate.id
		if type(id) ~= "string" or not id:match("^[%w_-]+$") then
			return Promise.reject("OpenCode did not return a valid restricted-session id.")
		end
		return server:request("/api/session/" .. id, "GET"):next(function(verified)
			session = session_from(verified, root)
			if not session or session.id ~= id then
				return Promise.reject("OpenCode did not confirm deny-all permissions for the draft session.")
			end
			return session
		end)
	end):next(function(session)
		return server:prompt(session.id, prompt):next(function()
			return session
		end)
	end)
end

local opencode_opts = vim.g.opencode_opts or {}
opencode_opts.contexts = vim.tbl_extend("keep", opencode_opts.contexts or {}, {
	["@this"] = builtin("this"),
	["@buffer"] = builtin("buffer"),
	["@buffers"] = builtin("buffers"),
	["@diagnostics"] = builtin("diagnostics"),
	["@marks"] = builtin("marks"),
	["@quickfix"] = builtin("quickfix"),
	["@visible"] = builtin("visible_text"),
})
vim.g.opencode_opts = opencode_opts
vim.o.autoread = true

vim.api.nvim_create_autocmd("FileType", {
	group = vim.api.nvim_create_augroup("ulvim_opencode", { clear = true }),
	pattern = "gitcommit",
	callback = function(ev)
		vim.keymap.set("n", "<leader>oc", function()
			local diff, err = M.staged_diff({ buf = ev.buf })
			if not diff then
				vim.notify(err or "Could not read staged changes.", vim.log.levels.WARN, { title = "OpenCode" })
				return
			end
			local root = repository_root(ev.buf)
			local prompt = "Draft one concise commit message for these staged changes. Return only the message; do not commit."
				.. "\n\nStaged diff:\n```diff\n"
				.. diff
				.. "\n```"
			require("opencode.server.discovery")
				.get()
				:next(function(server)
					return M.send_restricted_draft(server, root, prompt)
				end)
				:next(function(session)
					vim.notify(
						("Draft sent to restricted OpenCode session %s. Review and copy it from OpenCode."):format(
							session.id
						),
						vim.log.levels.INFO,
						{ title = "OpenCode" }
					)
				end)
				:catch(function(reason)
					vim.notify(tostring(reason), vim.log.levels.ERROR, { title = "OpenCode draft blocked" })
				end)
		end, { buffer = ev.buf, desc = "Draft commit message with OpenCode" })
	end,
})

return M
