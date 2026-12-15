' Synapane launcher: starts the local helper without any console window.
' The helper loads the model and opens the Synapane window; closing the window stops everything.
' Extra arguments are passed on: "--browser" opens Synapane in the default browser instead of its own window.
Set fso = CreateObject("Scripting.FileSystemObject")
Set sh = CreateObject("WScript.Shell")
sh.CurrentDirectory = fso.GetParentFolderName(WScript.ScriptFullName)
extra = ""
For Each a In WScript.Arguments
  extra = extra & " " & a
Next
sh.Run "node server\index.ts --open" & extra, 0, False
