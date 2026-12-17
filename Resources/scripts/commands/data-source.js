
/*!
 *
 * 4DView Pro library 0.0.0
 *
 * Copyright(c) 4D SAS.  All rights reserved.
 *
 * 4D (the "Software") and the corresponding source code remain
 * the exclusive property of 4D and/or its licensors and are protected by national
 * and/or international legislations.
 *
 * This file is part of the source code of the Software provided under the relevant
 * 4D License Agreement available on http://www.4D.com/license whose compliance
 * constitutes a prerequisite to any use of this file and more generally of the
 * Software and the corresponding source code.
 *
 */

(function () {

    // ═══════════════════════════════════════════════════════════════
    // 4D Bridge Adapter — routes REST operations through the C++
    // bridge ($4d._vp_dataSource) to avoid CORS issues.
    // Only used in DataClass mode.
    // ═══════════════════════════════════════════════════════════════

    const _4DBridgeAdapter = {

        // one page: resolves {records, count}, count being the total number of entities when 4D gives it
        readPage: function (dataClassName, params) {
            return new Promise(function (resolve, reject) {
                $4d._vp_dataSource('read', {
                    dataClassName: dataClassName,
                    params: params
                }, function (result, err) {
                    if (err) {
                        reject(err);
                    } else {
                        result = result || [];
                        var records = Array.isArray(result)
                            ? result
                            : result.__ENTITIES || result.rows || result.data || result.result || [];
                        resolve({ records: records, count: Array.isArray(result) ? null : result.__COUNT });
                    }
                });
            });
        },

        // all the entities, read by pages of `pageSize` (SpreadJS reads a remote table once, without paging)
        read: function (dataClassName, params, pageSize) {
            var records = [];
            var adapter = this;
            function next(skip) {
                return adapter.readPage(dataClassName, Object.assign({}, params, { top: pageSize, skip: skip })).then(function (page) {
                    records = records.concat(page.records);
                    var done = (page.records.length < pageSize)
                        || ((page.count != null) && (records.length >= page.count));
                    return done ? records : next(skip + page.records.length);
                });
            }
            return next(0);
        },

        create: function (dataClassName, entity) {
            return new Promise(function (resolve, reject) {
                $4d._vp_dataSource('create', {
                    dataClassName: dataClassName,
                    entity: entity
                }, function (result, err) {
                    if (err) reject(err);
                    else resolve(result);
                });
            });
        },

        update: function (dataClassName, entity, keyName) {
            return new Promise(function (resolve, reject) {
                $4d._vp_dataSource('update', {
                    dataClassName: dataClassName,
                    key: entityKey(entity, keyName),
                    entity: entity
                }, function (result, err) {
                    if (err) reject(err);
                    else resolve(result);
                });
            });
        },

        destroy: function (dataClassName, entity, keyName) {
            return new Promise(function (resolve, reject) {
                $4d._vp_dataSource('delete', {
                    dataClassName: dataClassName,
                    key: entityKey(entity, keyName)
                }, function (result, err) {
                    if (err) reject(err);
                    else resolve(result);
                });
            });
        }
    };

    function entityKey(entity, keyName) {
        return (keyName && entity[keyName] != null) ? entity[keyName] : entity.__KEY;
    }

    // keeps only the given fields of the records read from 4D: the columns of the data source are the schema
    // columns plus all the fields of the records (a table inserted in a worksheet shows them all)
    function projectRecords(records, fieldNames) {
        return records.map(function (record) {
            var projected = {};
            fieldNames.forEach(function (name) {
                if (record[name] !== undefined) {
                    projected[name] = record[name];
                }
            });
            return projected;
        });
    }

    // SpreadJS calls the remote change handlers (create, update, delete) with (data, fetchOptions),
    // data being one record or an array of records: runs `handler` on each record.
    function forEachRecord(data, handler) {
        if (Array.isArray(data)) {
            return Promise.all(data.map(handler));
        }
        return handler(data);
    }

    // ═══════════════════════════════════════════════════════════════
    // Type mapping: 4D ORDA attribute types → SpreadJS column types
    // ═══════════════════════════════════════════════════════════════

    function mapFieldType(fourDType) {
        if (!fourDType) {
            return 'string';
        }
        var lower = String(fourDType).toLowerCase();

        if (lower === 'number' || lower === 'long' || lower === 'long64'
            || lower === 'float' || lower === 'real' || lower === 'integer'
            || lower === 'byte' || lower === 'word') {
            return 'number';
        }
        if (lower === 'date') {
            return 'date';
        }
        if (lower === 'bool' || lower === 'boolean') {
            return 'boolean';
        }
        return 'string';
    }

    // ═══════════════════════════════════════════════════════════════
    // Schema builder from 4D ORDA attributes (passed from 4D side)
    // ═══════════════════════════════════════════════════════════════

    function buildSchemaFromAttributes(attributes) {
        var columns = {};

        if (Array.isArray(attributes)) {
            attributes.forEach(function (attr) {
                if (attr && attr.name) {
                    columns[attr.name] = {
                        dataType: mapFieldType(attr.type)
                    };
                }
            });
        }

        return { columns: columns };
    }

    // ═══════════════════════════════════════════════════════════════
    // Custom mode: normalize user-provided remote config into
    // SpreadJS DataManager remote functions
    // ═══════════════════════════════════════════════════════════════

    function buildCustomRemoteHandler(operationConfig, defaultMethod) {
        if (typeof operationConfig === 'function') {
            return operationConfig;
        }

        var url, method, headers;

        if (typeof operationConfig === 'string') {
            url = operationConfig;
            method = defaultMethod;
            headers = {};
        } else if (typeof operationConfig === 'object' && operationConfig !== null) {
            url = operationConfig.url;
            method = operationConfig.method || defaultMethod;
            headers = operationConfig.headers || {};
        }

        if (!url) {
            return null;
        }

        // read: (options), create / update / delete: (data, options), data being a record or an array of records
        return function (data) {
            var fetchOptions = {
                method: method,
                headers: Object.assign({ 'Accept': 'application/json' }, headers)
            };

            if (method !== 'GET' && method !== 'DELETE' && data != null) {
                fetchOptions.headers['Content-Type'] = 'application/json';
                fetchOptions.body = JSON.stringify(data);
            }

            return fetch(url, fetchOptions).then(function (response) {
                if (method === 'DELETE') {
                    return {};
                }
                return response.json();
            });
        };
    }

    function buildCustomRemote(remoteOptions, readOnly, permissions) {
        var remote = {};

        if (remoteOptions.read) {
            remote.read = buildCustomRemoteHandler(remoteOptions.read, 'GET');
        }

        if (!readOnly) {
            if (permissions.allowCreate && remoteOptions.create) {
                remote.create = buildCustomRemoteHandler(remoteOptions.create, 'POST');
            }
            if (permissions.allowUpdate && remoteOptions.update) {
                remote.update = buildCustomRemoteHandler(remoteOptions.update, 'PATCH');
            }
            // 'destroy' is accepted as an alias, SpreadJS calls 'delete'
            if (permissions.allowDelete && (remoteOptions.destroy || remoteOptions['delete'])) {
                remote['delete'] = buildCustomRemoteHandler(
                    remoteOptions.destroy || remoteOptions['delete'], 'DELETE'
                );
            }
        }

        return remote;
    }

    // ═══════════════════════════════════════════════════════════════
    // Relationships: declared by the data sources, registered in the
    // DataManager as soon as their two tables exist
    // ═══════════════════════════════════════════════════════════════

    // data source name -> relationships it declares:
    // [{sourceTableName, sourceDataClass, sourceField, sourceRelName, targetTableName, targetField, targetRelName}]
    var _relationDefs = {};

    // data source name -> {allowCreate, allowUpdate, allowDelete}, for the table sheets of the data source
    var _permissions = {};

    // data source name -> dataclass name (DataClass mode)
    var _dataClasses = {};

    // table of a relationship end: the data source with this name, or else a data source of this dataclass
    function relationTable(dataManager, tableName, dataClassName) {
        if (dataManager.tables[tableName]) {
            return dataManager.tables[tableName];
        }
        if (dataClassName) {
            var names = Object.keys(_dataClasses);
            for (var i = 0; i < names.length; i++) {
                if (_dataClasses[names[i]] === dataClassName && dataManager.tables[names[i]]) {
                    return dataManager.tables[names[i]];
                }
            }
        }
        return null;
    }

    function isRegistered(dataManager, sourceTable, sourceRelName, targetTable, targetRelName) {
        return (dataManager.relationships || []).some(function (rel) {
            return rel.sourceTable === sourceTable && rel.targetTable === targetTable
                && rel.sourceRelationshipName === sourceRelName && rel.targetRelationshipName === targetRelName;
        });
    }

    // registers the declared relationships whose two tables exist (the declaration order of the data sources does not matter)
    function applyRelations(dataManager) {
        Object.keys(_relationDefs).forEach(function (owner) {
            _relationDefs[owner].forEach(function (rel) {
                var sourceTable = relationTable(dataManager, rel.sourceTableName, rel.sourceDataClass);
                var targetTable = relationTable(dataManager, rel.targetTableName, null);
                if (!sourceTable || !targetTable
                    || isRegistered(dataManager, sourceTable, rel.sourceRelName, targetTable, rel.targetRelName)) {
                    return;
                }
                var sourceField = rel.sourceField || (sourceTable.options && sourceTable.options.primaryKey) || '__KEY';
                dataManager.addRelationship(sourceTable, sourceField, rel.sourceRelName,
                    targetTable, rel.targetField, rel.targetRelName);
            });
        });
    }

    // removes the registered relationships of a table (before it is replaced or removed)
    function removeRelations(dataManager, table) {
        (dataManager.relationships || []).slice().forEach(function (rel) {
            if (rel.sourceTable === table || rel.targetTable === table) {
                dataManager.removeRelationship(rel.sourceRelationshipName);
            }
        });
    }

    // options.relationships: {name: {on: "Table.field = OtherTable.otherField"; inverseName: "..."}}
    // "name" gives the related record of OtherTable in Table, "inverseName" (default: Table) the related records of Table in OtherTable
    function parseRelationships(tableName, relationships) {
        return Object.keys(relationships).map(function (name) {
            var definition = relationships[name] || {};
            var sides = String(definition.on || '').split('=');
            var ends = sides.map(function (side) {
                side = side.trim();
                var dot = side.lastIndexOf('.');
                return (dot > 0 && dot < side.length - 1) ? { table: side.substring(0, dot), field: side.substring(dot + 1) } : null;
            });
            if (sides.length !== 2 || !ends[0] || !ends[1]) {
                throw new Error('VP ADD DATA SOURCE: relationship "' + name + '" of "' + tableName
                    + '": "on" must be like "Table.field = OtherTable.otherField"');
            }
            return {
                sourceTableName: ends[0].table,
                sourceField: ends[0].field,
                sourceRelName: name,
                targetTableName: ends[1].table,
                targetField: ends[1].field,
                targetRelName: definition.inverseName ? String(definition.inverseName) : ends[0].table
            };
        });
    }

    // relatedEntity attributes of a DataClass data source: the related entity key is in the attribute
    function dataClassRelations(tableName, relations) {
        return (relations || []).filter(function (rel) {
            return rel.kind === 'relatedEntity';
        }).map(function (rel) {
            return {
                sourceTableName: rel.relatedDataClass,
                sourceDataClass: rel.relatedDataClass,
                sourceField: null, // primary key of the related data source
                sourceRelName: rel.inverseName || tableName,
                targetTableName: tableName,
                targetField: rel.name,
                targetRelName: rel.name
            };
        });
    }

    // ═══════════════════════════════════════════════════════════════
    // Table sheets
    // ═══════════════════════════════════════════════════════════════

    function allSheetTabs(spread) {
        var tabs = [];
        for (var i = 0; i < spread.getSheetTabCount(); i++) {
            var tab = spread.getSheetTab(i);
            if (tab) {
                tabs.push(tab);
            }
        }
        return tabs;
    }

    // table sheets displaying a DataManager table (also those of an imported document)
    function tableSheetsOf(spread, table) {
        return allSheetTabs(spread).filter(function (tab) {
            var view = (tab instanceof GC.Spread.Sheets.TableSheet.TableSheet) ? tab.getDataView() : null;
            return view && view.getTable && view.getTable() === table;
        });
    }

    var _rowActionNames = ['saveRow', 'resetRow', 'removeRow'];

    // an edit in a table sheet stays pending (pencil in the row header) until its row is saved:
    // save / reset / remove row actions, and new rows, as the data source allows
    function applyPermissions(sheetTab, permissions) {
        var rowActions = GC.Spread.Sheets.TableSheet.BuiltInRowActions;
        var actions = (sheetTab.rowActionOptions() || []).filter(function (action) {
            return _rowActionNames.indexOf(action && action.name) < 0;
        });
        if (permissions.allowCreate || permissions.allowUpdate) {
            actions.push(rowActions.saveRow, rowActions.resetRow);
        }
        if (permissions.allowDelete) {
            actions.push(rowActions.removeRow);
        }
        sheetTab.rowActionOptions(actions);
        sheetTab.options.allowAddNew = permissions.allowCreate;
    }

    // view columns: read-only when the data source cannot be changed (all the columns of the table when none is given)
    function viewColumns(table, columns, permissions, dataManager) {
        if (permissions.allowCreate || permissions.allowUpdate) {
            return columns;
        }
        if (columns.length === 0) {
            var relationships = relationshipNames(dataManager, table);
            columns = Object.keys(table.columns || {}).filter(function (name) {
                return relationships.indexOf(name) < 0;
            }).map(function (name) {
                return { value: name };
            });
        }
        return columns.map(function (column) {
            return Object.assign({}, (typeof column === 'string') ? { value: column } : column, { readonly: true });
        });
    }

    // shows `table` in a table sheet with a new view (its data is read from the data source)
    function showInTableSheet(sheetTab, table, viewName, columns, viewOptions, permissions, dataManager) {
        columns = viewColumns(table, columns || [], permissions, dataManager);
        var view = (viewOptions && Object.keys(viewOptions).length > 0)
            ? table.addView(viewName, columns, columns.length === 0, viewOptions)
            : table.addView(viewName, columns);
        applyPermissions(sheetTab, permissions);
        return view.fetch().then(function () {
            sheetTab.setDataView(view);
        });
    }

    // ═══════════════════════════════════════════════════════════════
    // Tables of a worksheet bound to a data source (VP CREATE TABLE,
    // Insert > Table > From Data Table): no relationship column
    // ═══════════════════════════════════════════════════════════════

    // A relationship column holds the related record (an object), displayed as "[object Object]" in a
    // worksheet table, which cannot show a path like "department.name" either (only a table sheet can).
    // The key of the related record stays in its own column.
    function relationshipNames(dataManager, dataTable) {
        var names = [];
        (dataManager.relationships || []).forEach(function (rel) {
            if (rel.sourceTable === dataTable) {
                names.push(rel.sourceRelationshipName);
            }
            if (rel.targetTable === dataTable) {
                names.push(rel.targetRelationshipName);
            }
        });
        return names;
    }

    function removeRelationshipColumns(table, dataSource) {
        if (!table || !table.range) {
            return;
        }
        var dataManager = Utils.spread.dataManager();
        var dataTable = (typeof dataSource === 'string') ? dataManager.tables[dataSource] : dataSource;
        var names = dataTable ? relationshipNames(dataManager, dataTable) : [];
        var before = table.range();
        for (var i = before.colCount - 1; i >= 0 && names.length > 0; i--) {
            if (names.indexOf(table.getColumnDataField(i)) >= 0) {
                table.deleteColumns(i, 1);
            }
        }
        if (table.range().colCount !== before.colCount) {
            // the Designer selects the inserted table with its initial columns: select the table as it is now
            setTimeout(function () {
                var sheet = Utils.spread.getActiveSheet();
                var selections = sheet ? sheet.getSelections() : [];
                var selection = selections.length === 1 ? selections[0] : null;
                if (selection && selection.row === before.row && selection.col === before.col
                    && selection.rowCount === before.rowCount && selection.colCount === before.colCount) {
                    var range = table.range();
                    sheet.setSelection(range.row, range.col, range.rowCount, range.colCount);
                }
            }, 0);
        }
    }

    // the Designer inserts these tables itself: wrap addFromDataSource (returns the table, or a promise of it)
    var TableManager = GC.Spread.Sheets.Tables.TableManager;
    if (TableManager && !TableManager.prototype._vpAddFromDataSource) {
        TableManager.prototype._vpAddFromDataSource = TableManager.prototype.addFromDataSource;
        TableManager.prototype.addFromDataSource = function (name, row, column, dataSource) {
            var result = this._vpAddFromDataSource.apply(this, arguments);
            if (result && typeof result.then === 'function') {
                return result.then(function (table) {
                    removeRelationshipColumns(table, dataSource);
                    return table;
                });
            }
            removeRelationshipColumns(result, dataSource);
            return result;
        };
    }

    // ═══════════════════════════════════════════════════════════════
    // Commands
    // ═══════════════════════════════════════════════════════════════

    Utils.addCommand('add-data-source', function (params) {

        var spread = Utils.spread;
        var dataManager = spread.dataManager();
        var tableName = params.name;
        var options = params.options || {};

        var readOnly = (typeof options.readOnly === 'boolean') ? options.readOnly : false;
        var permissions = {
            allowCreate: readOnly ? false : (typeof options.allowCreate === 'boolean' ? options.allowCreate : true),
            allowUpdate: readOnly ? false : (typeof options.allowUpdate === 'boolean' ? options.allowUpdate : true),
            allowDelete: readOnly ? false : (typeof options.allowDelete === 'boolean' ? options.allowDelete : true)
        };
        var pageSize = (typeof options.pageSize === 'number' && options.pageSize > 0) ? options.pageSize : 100;
        var tableOptions = {};
        var relationDefs = [];

        if (params.mode === 'dataclass') {

            var dataClassName = params.dataClassName;

            var keyName = params.primaryKey || '__KEY';
            var fieldNames = (params.attributes || []).map(function (attr) { return attr.name; });
            if (fieldNames.indexOf(keyName) < 0) {
                fieldNames.push(keyName);
            }
            (params.relations || []).forEach(function (rel) {
                if (rel.kind === 'relatedEntity') {
                    fieldNames.push(rel.name); // key of the related entity, used by the relationship
                }
            });

            tableOptions.schema = buildSchemaFromAttributes(params.attributes);
            tableOptions.primaryKey = keyName;

            tableOptions.remote = {
                read: function () {
                    // sorting and filtering are done by SpreadJS on the records
                    return _4DBridgeAdapter.read(dataClassName, {}, pageSize).then(function (records) {
                        return projectRecords(records, fieldNames);
                    });
                }
            };

            if (permissions.allowCreate) {
                tableOptions.remote.create = function (data) {
                    return forEachRecord(data, function (record) {
                        return _4DBridgeAdapter.create(dataClassName, record);
                    });
                };
            }
            if (permissions.allowUpdate) {
                tableOptions.remote.update = function (data) {
                    return forEachRecord(data, function (record) {
                        return _4DBridgeAdapter.update(dataClassName, record, keyName);
                    });
                };
            }
            if (permissions.allowDelete) {
                tableOptions.remote['delete'] = function (data) {
                    return forEachRecord(data, function (record) {
                        return _4DBridgeAdapter.destroy(dataClassName, record, keyName);
                    });
                };
            }

            relationDefs = dataClassRelations(tableName, params.relations);

        } else if (params.mode === 'data') {

            tableOptions.data = params.data;
            if (params.schema) {
                tableOptions.schema = params.schema;
            }

        } else {

            if (params.remote) {
                tableOptions.remote = buildCustomRemote(params.remote, readOnly, permissions);
            }
            if (params.schema) {
                tableOptions.schema = params.schema;
            }
        }

        // without autoSync or batch, SpreadJS keeps the changes local and never calls the remote handlers
        if (options.autoSync === false) {
            tableOptions.batch = true;
        } else if (tableOptions.remote) {
            tableOptions.autoSync = true;
        }

        if (params.primaryKey) {
            tableOptions.primaryKey = tableOptions.primaryKey || params.primaryKey;
        }

        if (params.relationships) {
            relationDefs = relationDefs.concat(parseRelationships(tableName, params.relationships));
        }

        // a data source with this name (added before, or from an imported document) is replaced:
        // its table sheets display the new one with the same columns
        var previous = dataManager.tables[tableName];
        var rebound = [];
        if (previous) {
            rebound = tableSheetsOf(spread, previous).map(function (tab) {
                var view = tab.getDataView();
                return { tab: tab, name: view.name, columns: (view.getColumnInfos ? view.getColumnInfos() : []) || [] };
            });
            removeRelations(dataManager, previous);
        }

        var table = dataManager.addTable(tableName, tableOptions);
        _permissions[tableName] = permissions;
        _relationDefs[tableName] = relationDefs;
        if (params.mode === 'dataclass') {
            _dataClasses[tableName] = params.dataClassName;
        } else {
            delete _dataClasses[tableName];
        }

        applyRelations(dataManager);

        rebound.forEach(function (sheet) {
            var columns = sheet.columns.map(function (column) {
                var copy = Object.assign({}, column);
                delete copy.readonly;
                return copy;
            });
            showInTableSheet(sheet.tab, table, sheet.name, columns, null, permissions, dataManager);
        });
    });


    Utils.addCommand('remove-data-source', function (params) {

        var spread = Utils.spread;
        var dataManager = spread.dataManager();
        var table = dataManager && dataManager.tables && dataManager.tables[params.name];

        if (table) {
            // a table sheet without its table breaks the whole document (display, export)
            var used = tableSheetsOf(spread, table).map(function (tab) { return tab.name(); });
            if (used.length > 0) {
                throw new Error('VP REMOVE DATA SOURCE: the data source "' + params.name
                    + '" is displayed in the table sheets: ' + used.join(', ') + '. Remove them first (VP REMOVE TABLE SHEET).');
            }
            removeRelations(dataManager, table);
            dataManager.removeTable(params.name);
        }
        delete _permissions[params.name];
        delete _relationDefs[params.name];
        delete _dataClasses[params.name];
    });


    Utils.addCommand('create-table-sheet', function (params) {

        var spread = Utils.spread;
        var dataManager = spread.dataManager();
        var table = dataManager.tables[params.source];

        if (!table) {
            throw new Error('VP ADD TABLE SHEET: no data source named "' + params.source + '" (VP ADD DATA SOURCE)');
        }

        // the name of the sheet tab; the view of the data source table displayed by the sheet has the name viewName (default: the sheet name)
        var sheetName = String(params.name || '');
        if (sheetName === '') {
            throw new Error('VP ADD TABLE SHEET: the sheet name is empty');
        }
        if (spread.getSheetTab(sheetName) || spread.getSheetFromName(sheetName)) {
            throw new Error('VP ADD TABLE SHEET: a sheet named "' + sheetName + '" already exists');
        }
        var viewName = (params.viewName != null && String(params.viewName) !== '') ? String(params.viewName) : sheetName;
        // addView replaces a view with the same name, still displayed by its sheet or table (VP CREATE TABLE also adds a view)
        if (table.views && table.views[viewName]) {
            throw new Error('VP ADD TABLE SHEET: the data source "' + params.source + '" already has a view named "' + viewName + '"');
        }

        // after the last sheet: getSheetTabCount counts the table sheets (getSheetCount the worksheets), which come after the worksheets
        var sheetTab = spread.addSheetTab(spread.getSheetTabCount(), sheetName, GC.Spread.Sheets.SheetType.tableSheet);
        if (!sheetTab) {
            throw new Error('VP ADD TABLE SHEET: cannot add the sheet "' + sheetName + '"');
        }
        // index option: position in the tab strip, among the worksheets and the table sheets (0 = first)
        if (typeof params.index === 'number' && isFinite(params.index)) {
            var last = spread.getSheetCount() + spread.getSheetTabCount() - 1;
            var position = Math.min(Math.max(Math.floor(params.index), 0), last);
            if (position !== spread.getSheetPosition(sheetName)) {
                spread.changeSheetPosition(sheetName, position);
            }
        }

        var viewOptions = {};
        if (params.defaultColumnWidth != null) {
            viewOptions.defaultColumnWidth = params.defaultColumnWidth;
        }
        var permissions = _permissions[params.source] || { allowCreate: true, allowUpdate: true, allowDelete: true };
        showInTableSheet(sheetTab, table, viewName, params.columns || [], viewOptions, permissions, dataManager);
    });


    Utils.addCommand('remove-table-sheet', function (params) {

        var spread = Utils.spread;
        var sheetName = params.name;

        // table sheets are not in spread.sheets (worksheets only): look up the sheet tab by name
        var sheetTab = spread.getSheetTab(sheetName);
        if (!(sheetTab instanceof GC.Spread.Sheets.TableSheet.TableSheet)) {
            return;
        }

        var view = sheetTab.getDataView();
        var table = view && view.getTable ? view.getTable() : null;

        spread.removeSheetTab(sheetName);

        if (table && view.name && table.views && table.views[view.name]) {
            table.removeView(view.name);
        }
    });

})();
