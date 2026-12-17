//%attributes = {"invisible":true,"shared":true}
#DECLARE($area : Text; $name : Text; $source : Text; $options : Object)

If (vp_initStorage)
	
	var $nbParameters:=Count parameters:C259
	
	err_TRY
	
	If (Check_parameters_count(3; $nbParameters))
		
		If (vp_isReady($area; Current method name:C684))
			
			var $params:={}
			
			// $name is the name of the sheet tab (VP REMOVE TABLE SHEET); options.viewName the name of its DataManager view (default: $name)
			$params.name:=$name
			$params.source:=$source
			
			If ($nbParameters>=4) && ($options#Null:C1517)
				If ($options.columns#Null:C1517)
					$params.columns:=$options.columns.copy()
				End if 
				If ($options.defaultColumnWidth#Null:C1517)
					$params.defaultColumnWidth:=$options.defaultColumnWidth
				End if 
				If (String:C10($options.viewName)#"")
					$params.viewName:=String:C10($options.viewName)
				End if 
				// position among all the sheet tabs (worksheets and TableSheets), 0 = first; default: after the last one
				If (Value type:C1509($options.index)=Is real:K8:4) || (Value type:C1509($options.index)=Is longint:K8:6)
					$params.index:=Num:C11($options.index)
				End if 
			End if 
			
			vp_runFunction($area; "create-table-sheet"; $params)
			
		End if 
	End if 
	
	err_FINALLY
	
End if 
