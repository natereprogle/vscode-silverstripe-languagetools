<?php
namespace SilverStripe\ORM;

class DataObject
{
    private static $fixed_fields = ['ID' => 'PrimaryKey', 'Created' => 'DBDatetime'];

    private static $casting = ['Link' => 'Text'];
}
