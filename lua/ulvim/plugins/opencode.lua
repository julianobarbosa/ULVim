-- OpenCode is ULVim's default assistant. The commit-buffer action sends only a
-- draft request; the user reviews and saves the message.
local M = {}

local function builtin(name)
	return function(context) return require("opencode.context.builtins")[name](context) end
end

function M.staged_diff(context)
	local buf = context and context.buf
	if not buf then return nil end
	local root
	if buf and vim.fn.exists("*FugitiveWorkTree") == 1 then root = vim.fn.FugitiveWorkTree(buf) end
	if not root or root == "" then root = vim.fs.root(buf, ".git") end
	if not root or root == "" then return nil end
	local result = vim.system({ "git", "diff", "--cached", "--no-ext-diff", "--" }, {
		cwd = root,
		text = true,
		timeout = 5000,
	}):wait()
	if result.code ~= 0 or result.stdout == "" then return nil end
	return result.stdout
end

vim.g.opencode_opts = {
	contexts = {
		["@this"] = builtin("this"),
		["@buffer"] = builtin("buffer"),
		["@buffers"] = builtin("buffers"),
		["@diagnostics"] = builtin("diagnostics"),
		["@marks"] = builtin("marks"),
		["@quickfix"] = builtin("quickfix"),
		["@visible"] = builtin("visible_text"),
		["@staged-diff"] = M.staged_diff,
	},
}
vim.o.autoread = true

vim.api.nvim_create_autocmd("FileType", {
	group = vim.api.nvim_create_augroup("ulvim_opencode", { clear = true }),
	pattern = "gitcommit",
	callback = function(ev)
		vim.keymap.set("n", "<leader>oc", function()
			require("opencode").ask(
				"Draft one concise commit message for these staged changes. Return only the message; do not commit. @staged-diff"
			)
		end, { buffer = ev.buf, desc = "Draft commit message with OpenCode" })
	end,
})

return M
